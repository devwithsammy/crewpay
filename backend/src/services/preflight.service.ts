import { MAX_OPS_PER_TX, type Currency } from '@crewpay/shared/constants';
import { fromStroops, sumAmounts, toStroops } from '@crewpay/shared/money';
import * as gateway from '../integrations/stellar/gateway';
import { issuerFor, network } from '../integrations/stellar/network';
import * as repo from '../repositories/scoped';
import type { Ctx } from './context';

export interface PayableLine { id: string; name: string; address: string; amount: string }
export interface LineCheck { id: string; name: string; address: string; amount: string; ok: boolean; problem: string | null }

async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }));
  return results;
}

/** Can each recipient actually receive this asset right now? Read from the ledger. */
export async function checkRecipients(currency: Currency, lines: PayableLine[]): Promise<LineCheck[]> {
  const addresses = [...new Set(lines.map((line) => line.address))];
  const accounts = new Map(await mapLimit(addresses, 8, async (address) => [address, await gateway.loadAccount(address)] as const));
  const totals = new Map<string, bigint>();
  for (const line of lines) totals.set(line.address, (totals.get(line.address) ?? 0n) + toStroops(line.amount));

  return lines.map((line) => {
    const account = accounts.get(line.address);
    let problem: string | null = null;
    if (!account) problem = 'This wallet has not been activated on Stellar. It needs a small XLM balance first.';
    else if (account.memoRequired) problem = 'This wallet requires its own memo (common for exchange deposits). Use a personal wallet address.';
    else if (currency === 'USDC' && line.address !== issuerFor('USDC')) {
      if (!account.usdcTrustline) problem = 'This wallet has not added USDC yet. The recipient needs to add the USDC asset in their wallet.';
      else if (!account.usdcTrustline.authorized) problem = 'This wallet is not authorized to receive USDC.';
      else if (toStroops(account.usdcTrustline.room) < totals.get(line.address)!) problem = 'This wallet has a USDC limit that is too low for this amount.';
    }
    return { ...line, ok: !problem, problem };
  });
}

export interface FundsCheck {
  sourceAddress: string | null;
  available: string | null;
  required: string;
  /** Upper bound in XLM. The network usually charges much less. */
  maxFee: string;
  transactions: number;
  problems: string[];
}

export async function checkFunds(source: string | null, currency: Currency, amounts: string[]): Promise<FundsCheck> {
  const required = sumAmounts(amounts);
  const fee = BigInt(await gateway.feePerOperation()) * BigInt(amounts.length);
  const base = {
    sourceAddress: source, required, maxFee: fromStroops(fee), transactions: Math.ceil(amounts.length / MAX_OPS_PER_TX),
  };
  if (!source) return { ...base, available: null, problems: ['No treasury wallet is connected. An owner can connect one in Settings.'] };
  const account = await gateway.loadAccount(source);
  if (!account) return { ...base, available: '0.00', problems: ['The treasury wallet has not been activated on Stellar.'] };
  const problems: string[] = [];
  const available = toStroops(account.spendable[currency]);
  const needed = toStroops(required);
  if (currency === 'USDC' && !account.usdcTrustline) problems.push('The treasury wallet has not added USDC yet.');
  else if (currency === 'XLM' ? available < needed + fee : available < needed) {
    problems.push(`The treasury can spend ${fromStroops(available)} ${currency}, but this needs ${required} ${currency}${currency === 'XLM' ? ' plus fees' : ''}.`);
  }
  if (currency === 'USDC' && toStroops(account.spendable.XLM) < fee) {
    problems.push(`The treasury needs about ${fromStroops(fee)} XLM available for network fees.`);
  }
  return { ...base, available: fromStroops(available), problems };
}

export const primaryWallet = (ctx: Ctx) => repo.wallets.findOne(ctx.orgId, { network: network().id, isPrimary: true });

export async function preflight(ctx: Ctx, currency: Currency, lines: PayableLine[], source?: string) {
  const address = source ?? (await primaryWallet(ctx))?.address ?? null;
  const recipients = await checkRecipients(currency, lines);
  const payable = recipients.filter((line) => line.ok);
  const funds = await checkFunds(address, currency, (payable.length ? payable : recipients).map((line) => line.amount));
  return { network: network().label, currency, recipients, funds, ready: recipients.every((line) => line.ok) && !funds.problems.length };
}
