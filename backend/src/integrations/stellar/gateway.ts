import {
  Account, BASE_FEE, Horizon, Keypair, Memo, NotFoundError, Operation, Transaction, TransactionBuilder,
} from '@stellar/stellar-sdk';
import type { Currency } from '@crewpay/shared/constants';
import { fromStroops, toStroops } from '@crewpay/shared/money';
import { env } from '../../config/env';
import { unavailable } from '../../http/errors';
import { assetFor, network } from './network';

export interface AccountSnapshot {
  address: string;
  sequence: string;
  /** Total held. */
  balances: Record<Currency, string>;
  /** What can leave the account: excludes the XLM reserve and amounts locked in offers. */
  spendable: Record<Currency, string>;
  usdcTrustline: { authorized: boolean; room: string } | null;
  signers: string[];
  memoRequired: boolean;
}

export interface LedgerTransaction {
  successful: boolean;
  ledger: number;
  feeCharged: string;
  createdAt: Date;
  resultXdr: string;
}

export type SubmitOutcome =
  | { kind: 'accepted' }
  | { kind: 'rejected'; code: string; operationCodes: string[] }
  | { kind: 'unknown' };

const BASE_RESERVE = 5_000_000n;
const max = (a: bigint, b: bigint) => (a > b ? a : b);

let server: { url: string; instance: Horizon.Server } | undefined;
function horizon(): Horizon.Server {
  const { horizonUrl } = network();
  if (server?.url !== horizonUrl) {
    server = { url: horizonUrl, instance: new Horizon.Server(horizonUrl, { allowHttp: horizonUrl.startsWith('http://') }) };
  }
  return server.instance;
}

const statusOf = (error: unknown) => (error as { response?: { status?: number } })?.response?.status;

async function read<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof NotFoundError || statusOf(error) === 404) return null;
    throw unavailable('The Stellar network could not be reached. Please try again shortly.', 'stellar_unreachable');
  }
}

/** Reads an account from the ledger. Null means it has never been funded. */
export async function loadAccount(address: string): Promise<AccountSnapshot | null> {
  const account = await read(() => horizon().loadAccount(address));
  if (!account) return null;
  const { usdcIssuer } = network();
  let xlm = 0n;
  let xlmSpendable = 0n;
  let usdc = 0n;
  let usdcSpendable = 0n;
  let usdcTrustline: AccountSnapshot['usdcTrustline'] = null;
  for (const line of account.balances) {
    if (line.asset_type === 'native') {
      xlm = toStroops(line.balance);
      const entries = 2n + BigInt(account.subentry_count) + BigInt(account.num_sponsoring ?? 0) - BigInt(account.num_sponsored ?? 0);
      xlmSpendable = max(0n, xlm - entries * BASE_RESERVE - toStroops(line.selling_liabilities ?? '0'));
    } else if ('asset_code' in line && line.asset_code === 'USDC' && line.asset_issuer === usdcIssuer) {
      usdc = toStroops(line.balance);
      usdcSpendable = max(0n, usdc - toStroops(line.selling_liabilities ?? '0'));
      const room = max(0n, toStroops(line.limit) - usdc - toStroops(line.buying_liabilities ?? '0'));
      usdcTrustline = { authorized: line.is_authorized !== false, room: fromStroops(room) };
    }
  }
  return {
    address,
    sequence: account.sequenceNumber(),
    balances: { USDC: fromStroops(usdc), XLM: fromStroops(xlm) },
    spendable: { USDC: fromStroops(usdcSpendable), XLM: fromStroops(xlmSpendable) },
    usdcTrustline,
    signers: account.signers.filter((signer) => signer.weight > 0).map((signer) => signer.key),
    memoRequired: Boolean((account.data_attr as Record<string, string> | undefined)?.['config.memo_required']),
  };
}

/** Network time, so a skewed server clock cannot shorten or extend a transaction's life. */
export async function latestLedgerTime(): Promise<Date> {
  const page = await read(() => horizon().ledgers().order('desc').limit(1).call());
  if (!page?.records.length) throw unavailable('The Stellar network could not be reached. Please try again shortly.', 'stellar_unreachable');
  return new Date(page.records[0].closed_at);
}

/** Maximum bid per operation in stroops. The network usually charges less. */
export async function feePerOperation(): Promise<number> {
  const stats = await read(() => horizon().feeStats());
  const typical = Number(stats?.fee_charged.p90 ?? BASE_FEE);
  return Math.min(env().STELLAR_MAX_FEE_PER_OP, Math.max(Number(BASE_FEE), typical) * 2);
}

export async function findTransaction(hash: string): Promise<LedgerTransaction | null> {
  const record = await read(() => horizon().transactions().transaction(hash).call());
  if (!record) return null;
  return {
    successful: record.successful,
    ledger: Number(record.ledger_attr),
    feeCharged: fromStroops(BigInt(record.fee_charged)),
    createdAt: new Date(record.created_at),
    resultXdr: record.result_xdr,
  };
}

export interface PaymentOperation { destination: string; amount: string }

export function buildPaymentTransaction(input: {
  source: string; sequence: string; currency: Currency; operations: PaymentOperation[]; memo: string; feePerOperation: number; validUntil: Date;
}): { xdr: string; hash: string; sequence: string } {
  const asset = assetFor(input.currency);
  const builder = new TransactionBuilder(new Account(input.source, input.sequence), {
    fee: String(input.feePerOperation),
    networkPassphrase: network().passphrase,
    timebounds: { minTime: 0, maxTime: Math.floor(input.validUntil.getTime() / 1000) },
  }).addMemo(Memo.text(input.memo));
  for (const { destination, amount } of input.operations) {
    // The SDK wants no trailing-zero ambiguity: at most seven decimals, which `amount` already guarantees.
    builder.addOperation(Operation.payment({ destination, asset, amount }));
  }
  const transaction = builder.build();
  return { xdr: transaction.toXDR(), hash: toHex(transaction.hash()), sequence: transaction.sequence };
}

/** Zero-sequence transaction that proves control of an address. It can never be executed. */
export function buildOwnershipChallenge(address: string, nonce: string, minutes: number): { xdr: string; hash: string } {
  const now = Math.floor(Date.now() / 1000);
  const transaction = new TransactionBuilder(new Account(address, '-1'), {
    fee: BASE_FEE,
    networkPassphrase: network().passphrase,
    timebounds: { minTime: now - 300, maxTime: now + minutes * 60 },
  }).addOperation(Operation.manageData({ name: 'CrewPay wallet check', value: nonce })).build();
  return { xdr: transaction.toXDR(), hash: toHex(transaction.hash()) };
}

const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

/** Returns the hash and which of `signers` really signed, or null when the text is not a transaction. */
export function inspectSignedTransaction(xdr: string, signers: string[]): { hash: string; signedBy: string[] } | null {
  let transaction: Transaction;
  try {
    const parsed = TransactionBuilder.fromXDR(xdr.trim(), network().passphrase);
    if (!(parsed instanceof Transaction)) return null;
    transaction = parsed;
  } catch {
    return null;
  }
  const digest = transaction.hash();
  const signedBy = signers.filter((signer) => {
    if (!signer.startsWith('G')) return false;
    const keypair = Keypair.fromPublicKey(signer);
    return transaction.signatures.some(({ signature }) => {
      try {
        // XDR types differ between SDK majors: some expose the opaque value directly, some wrap it.
        const raw = signature as unknown as Uint8Array | { value: Uint8Array };
        return keypair.verify(digest, Buffer.from(raw instanceof Uint8Array ? raw : raw.value));
      } catch {
        return false;
      }
    });
  });
  return { hash: toHex(digest), signedBy };
}

export async function submitTransaction(signedXdr: string): Promise<SubmitOutcome> {
  const transaction = TransactionBuilder.fromXDR(signedXdr, network().passphrase);
  try {
    await horizon().submitTransaction(transaction, { skipMemoRequiredCheck: true });
    return { kind: 'accepted' };
  } catch (error) {
    const response = (error as { response?: { status?: number; data?: unknown; extras?: unknown } }).response;
    const body = (response?.data ?? response) as
      { extras?: { result_codes?: { transaction?: string; operations?: string[] } } } | undefined;
    const codes = body?.extras?.result_codes;
    if (codes?.transaction) return { kind: 'rejected', code: codes.transaction, operationCodes: codes.operations ?? [] };
    // A timeout or dropped connection says nothing about whether the payment went through.
    return { kind: 'unknown' };
  }
}
