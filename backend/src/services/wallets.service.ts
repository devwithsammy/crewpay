import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { CURRENCIES } from '@crewpay/shared/constants';
import { sumAmounts } from '@crewpay/shared/money';
import type { WalletRow } from '../db/models';
import { badRequest, conflict, isDuplicateKey, notFound } from '../http/errors';
import * as gateway from '../integrations/stellar/gateway';
import { network } from '../integrations/stellar/network';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Ctx } from './context';
import { findOwnEmployee } from './employees.service';
import { stellarAddress, text } from './validation';

const CHALLENGE_MINUTES = 15;

export const challengeInput = z.object({ address: stellarAddress });
export const connectInput = z.object({
  address: stellarAddress,
  label: text(60).default('Treasury'),
  provider: z.enum(['freighter', 'albedo', 'manual']),
  signedXdr: z.string().min(1).max(10_000),
});

const walletDto = (row: WalletRow) => ({
  id: String(row._id), address: row.address, label: row.label, provider: row.provider, isPrimary: row.isPrimary, createdAt: row.createdAt,
});

export async function createChallenge(ctx: Ctx, { address }: z.infer<typeof challengeInput>) {
  assertCan(ctx, 'self:view');
  const { xdr, hash } = gateway.buildOwnershipChallenge(address, randomBytes(32).toString('base64url'), CHALLENGE_MINUTES);
  await repo.walletChallenges.create(ctx.orgId, {
    hash, address, userId: ctx.actor.id, expiresAt: new Date(Date.now() + CHALLENGE_MINUTES * 60_000),
  });
  return { xdr, networkPassphrase: network().passphrase };
}

async function proveOwnership(ctx: Ctx, address: string, signedXdr: string) {
  const signed = gateway.inspectSignedTransaction(signedXdr, [address]);
  if (!signed) throw badRequest('That is not a signed Stellar transaction for this network.');
  if (!signed.signedBy.length) throw badRequest('The signature does not match this wallet address.');
  // Deleting is the claim, so a challenge works once.
  const used = await repo.walletChallenges.remove(ctx.orgId, { hash: signed.hash, address, userId: ctx.actor.id, expiresAt: { $gt: new Date() } });
  if (!used) throw badRequest('This wallet check has expired. Please connect again.');
}

export async function connectTreasury(ctx: Ctx, input: z.infer<typeof connectInput>) {
  assertCan(ctx, 'wallets:manage');
  await proveOwnership(ctx, input.address, input.signedXdr);
  const { id } = network();
  try {
    const isPrimary = await repo.wallets.count(ctx.orgId, { network: id }) === 0;
    const wallet = await repo.wallets.create(ctx.orgId, {
      address: input.address, label: input.label, provider: input.provider, network: id, isPrimary, connectedBy: ctx.actor.id,
    });
    await recordAudit(ctx, {
      action: 'wallet.connected', resourceType: 'wallet', resourceId: wallet._id, summary: `Connected treasury wallet ${input.label}`,
      metadata: { address: input.address, provider: input.provider, network: id },
    });
    return walletDto(wallet);
  } catch (error) {
    throw isDuplicateKey(error) ? conflict('This wallet is already connected.') : error;
  }
}

export async function connectOwnWallet(ctx: Ctx, input: z.infer<typeof connectInput>) {
  assertCan(ctx, 'self:view');
  const employee = await findOwnEmployee(ctx);
  if (!employee) throw notFound('Your team profile');
  await proveOwnership(ctx, input.address, input.signedXdr);
  await repo.employees.update(ctx.orgId, { _id: employee._id }, { walletAddress: input.address, walletVerifiedAt: new Date() });
  await recordAudit(ctx, {
    action: 'employee.wallet_connected', resourceType: 'employee', resourceId: employee._id,
    summary: `${employee.fullName} connected their wallet`, metadata: { from: employee.walletAddress, to: input.address },
  });
}

export async function disconnectWallet(ctx: Ctx, id: string) {
  assertCan(ctx, 'wallets:manage');
  const wallet = await repo.wallets.findById(ctx.orgId, id);
  if (!wallet) throw notFound('Wallet');
  if (await repo.transactions.count(ctx.orgId, { sourceAddress: wallet.address, status: { $in: ['submitting', 'submitted'] } })) {
    throw conflict('A payment from this wallet is still being confirmed. Try again once it settles.');
  }
  await repo.wallets.remove(ctx.orgId, { _id: id });
  if (wallet.isPrimary) await repo.wallets.update(ctx.orgId, { network: wallet.network }, { isPrimary: true });
  await recordAudit(ctx, { action: 'wallet.disconnected', resourceType: 'wallet', resourceId: id, summary: `Disconnected ${wallet.label}`, metadata: { address: wallet.address } });
}

export async function makePrimary(ctx: Ctx, id: string) {
  assertCan(ctx, 'wallets:manage');
  const wallet = await repo.wallets.findById(ctx.orgId, id);
  if (!wallet) throw notFound('Wallet');
  await repo.wallets.updateMany(ctx.orgId, { network: wallet.network }, { isPrimary: false });
  await repo.wallets.update(ctx.orgId, { _id: id }, { isPrimary: true });
  await recordAudit(ctx, { action: 'wallet.primary_changed', resourceType: 'wallet', resourceId: id, summary: `Made ${wallet.label} the primary treasury wallet` });
}

/** Live balances from the ledger. An unreachable network is reported, never papered over with zeros. */
export async function getTreasury(ctx: Ctx) {
  assertCan(ctx, 'finance:view');
  const config = network();
  const rows = await repo.wallets.find(ctx.orgId, { network: config.id }, { sort: { isPrimary: -1, createdAt: 1 } });
  const wallets = await Promise.all(rows.map(async (row) => {
    try {
      const account = await gateway.loadAccount(row.address);
      return {
        ...walletDto(row), state: account ? 'live' as const : 'unfunded' as const,
        balances: account?.balances ?? { USDC: '0.00', XLM: '0.00' }, spendable: account?.spendable ?? { USDC: '0.00', XLM: '0.00' },
        hasUsdcTrustline: Boolean(account?.usdcTrustline),
      };
    } catch {
      return { ...walletDto(row), state: 'unavailable' as const, balances: null, spendable: null, hasUsdcTrustline: null };
    }
  }));
  const complete = wallets.every((wallet) => wallet.balances);
  return {
    network: { id: config.id, label: config.label, passphrase: config.passphrase, usdcIssuer: config.usdcIssuer },
    wallets,
    totals: complete
      ? Object.fromEntries(CURRENCIES.map((code) => [code, sumAmounts(wallets.map((wallet) => wallet.balances![code]))])) as Record<'USDC' | 'XLM', string>
      : null,
  };
}
