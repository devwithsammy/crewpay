/**
 * End to end against a real Stellar network: real accounts, a real issued asset, real signatures and ledger
 * lookups. Defaults to a local quickstart node; NETWORK_TEST=testnet runs the same flow on Stellar Testnet.
 */
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder, type xdr } from '@stellar/stellar-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, configure, dropDatabase, person, sign } from './helpers';

const onTestnet = process.env.NETWORK_TEST === 'testnet';
const horizonUrl = process.env.STELLAR_HORIZON_URL ?? (onTestnet ? 'https://horizon-testnet.stellar.org' : 'http://localhost:8000');
const friendbot = onTestnet ? 'https://friendbot.stellar.org' : `${horizonUrl}/friendbot`;
const passphrase = onTestnet ? Networks.TESTNET : Networks.STANDALONE;
const server = new Horizon.Server(horizonUrl, { allowHttp: true });
/** Stands in for Circle, whose key we obviously do not have. */
const issuer = Keypair.random();
const usdc = new Asset('USDC', issuer.publicKey());
const lookalike = Keypair.random();
const treasury = Keypair.random();
const [ada, ben, chi, noTrust, wrongTrust, unfunded] = Array.from({ length: 6 }, () => Keypair.random());

async function send(source: Keypair, operations: xdr.Operation[], signers = [source]) {
  const account = await server.loadAccount(source.publicKey());
  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase }).setTimeout(60);
  operations.forEach((operation) => builder.addOperation(operation));
  const transaction = builder.build();
  transaction.sign(...signers);
  return server.submitTransaction(transaction);
}
const fund = async (address: string) => {
  const response = await fetch(`${friendbot}?addr=${address}`);
  if (!response.ok) throw new Error(`friendbot: ${await response.text()}`);
};
const balance = async (address: string) => {
  const line = (await server.loadAccount(address)).balances.find((row) => 'asset_issuer' in row && row.asset_issuer === issuer.publicKey());
  return line?.balance;
};

let owner: Client;
let walletId: string;
const people: Record<string, string> = {};

async function approvedPayroll(employeeIds: string[], extra: object = {}) {
  const run = await owner.ok('POST', '/payrolls', { frequency: 'one_time', employeeIds, ...extra });
  const { id } = await owner.ok('POST', `/payrolls/${run.id}/submit`);
  await owner.ok('POST', `/payment-requests/${id}/approve`, {});
  return { id: id as string, payrollId: run.id as string };
}
const prepare = (id: string, extra: object = {}) => owner.in('POST', `/payment-requests/${id}/prepare`, { walletId, ...extra });
const signed = (prepared: { transactions: { xdr: string }[]; networkPassphrase: string }, key = treasury, index = 0) =>
  ({ signedXdr: sign(prepared.transactions[index].xdr, prepared.networkPassphrase, key) });

beforeAll(async () => {
  configure({ STELLAR_NETWORK: onTestnet ? 'testnet' : 'local', STELLAR_HORIZON_URL: horizonUrl, STELLAR_USDC_ISSUER: issuer.publicKey() });
  // Friendbot spends one account's sequence numbers, so fund a few at a time.
  for (const key of [issuer, lookalike, treasury, ada, ben, chi, noTrust, wrongTrust]) await fund(key.publicKey());
  const trust = (key: Keypair) => Operation.changeTrust({ asset: usdc, source: key.publicKey() });
  await send(treasury, [
    ...[treasury, ada, ben, chi].map(trust),
    Operation.changeTrust({ asset: new Asset('USDC', lookalike.publicKey()), source: wrongTrust.publicKey() }),
  ], [treasury, ada, ben, chi, wrongTrust]);
  await send(issuer, [Operation.payment({ destination: treasury.publicKey(), asset: usdc, amount: '10000' })]);

  const { handleApi } = await import('@/server/api');
  owner = await (await new Client(handleApi).register('Olivia Owner')).createOrg('Chain Co');
  for (const [name, key] of Object.entries({ Ada: ada, Ben: ben, Chi: chi, NoTrust: noTrust, WrongTrust: wrongTrust, Unfunded: unfunded })) {
    people[name] = (await owner.ok('POST', '/employees', person(name, key.publicKey()))).id;
  }
});
afterAll(dropDatabase);

describe('treasury wallet', () => {
  it('connects only with proof of ownership', async () => {
    const address = treasury.publicKey();
    const challenge = await owner.ok('POST', '/wallets/challenge', { address });
    const forged = await owner.in('POST', '/wallets', { address, provider: 'manual', signedXdr: sign(challenge.xdr, challenge.networkPassphrase, ada) });
    expect(forged.status).toBe(422);
    const proof = { address, provider: 'manual', signedXdr: sign(challenge.xdr, challenge.networkPassphrase, treasury) };
    walletId = (await owner.ok('POST', '/wallets', proof)).id;
    expect((await owner.in('POST', '/wallets', proof)).status).toBe(422);
    const live = await owner.ok('GET', '/wallets');
    expect(live.totals.USDC).toBe('10000.00');
    expect(live.wallets[0].state).toBe('live');
  });
});

describe('payroll on the ledger', () => {
  it('pays a batch, verifies it, and writes receipts and books', async () => {
    const run = await approvedPayroll([people.Ada, people.Ben], { adjustments: [{ employeeId: people.Ada, bonus: '25.5' }] });
    const prepared = await prepare(run.id);
    expect(prepared.status).toBe(200);
    // Preparing twice returns the same transaction rather than a second one.
    expect((await prepare(run.id)).data.transactions[0].hash).toBe(prepared.data.transactions[0].hash);
    const [transaction] = prepared.data.transactions;

    // Signed by the wrong key, or altered in any way: refused before it reaches the network.
    expect((await owner.in('POST', `/transactions/${transaction.id}/submit`, signed(prepared.data, ada))).status).toBe(422);
    const other = new TransactionBuilder(await server.loadAccount(treasury.publicKey()), { fee: BASE_FEE, networkPassphrase: passphrase })
      .addOperation(Operation.payment({ destination: chi.publicKey(), asset: usdc, amount: '9999' })).setTimeout(60).build();
    other.sign(treasury);
    const swapped = await owner.in('POST', `/transactions/${transaction.id}/submit`, { signedXdr: other.toXDR() });
    expect(swapped.error.details.code).toBe('transaction_mismatch');

    // Two clicks at once still make one payment.
    const payload = signed(prepared.data);
    const results = await Promise.all([1, 2].map(() => owner.ok('POST', `/transactions/${transaction.id}/submit`, payload)));
    expect(results.some((result) => result.status === 'confirmed')).toBe(true);
    const request = await owner.ok('POST', `/payment-requests/${run.id}/refresh`);
    expect(request.status).toBe('completed');
    expect(await balance(ada.publicKey())).toBe('125.5000000');
    expect(await balance(ben.publicKey())).toBe('100.0000000');

    const onLedger = await server.transactions().transaction(transaction.hash).call();
    expect(onLedger.successful).toBe(true);
    expect(onLedger.memo).toBe(request.reference);
    expect(request.transactions[0].ledger).toBe(Number(onLedger.ledger_attr));

    const receipts = await owner.ok('GET', '/receipts');
    expect(receipts).toHaveLength(2);
    expect(receipts[0]).toMatchObject({ hash: transaction.hash, status: 'confirmed', kind: 'remuneration' });
    const pdf = await owner.raw('GET', `/organizations/${owner.org}/receipts/${receipts[0].id}/pdf`);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');

    const dashboard = await owner.ok('GET', '/dashboard');
    expect(dashboard.totals).toMatchObject({ paid: '225.50', payroll: '225.50', verified: '225.50', sample: '0.00' });
    expect((await owner.ok('GET', `/payrolls/${run.payrollId}`)).status).toBe('completed');
    expect((await prepare(run.id)).status).toBe(409);
  });

  it('reports partial failure per person and lets the rest be retried', async () => {
    const run = await approvedPayroll([people.Ada, people.NoTrust, people.WrongTrust, people.Unfunded]);
    const blocked = await prepare(run.id);
    expect(blocked.status).toBe(422);
    // The look-alike "USDC" from another issuer does not count.
    expect(blocked.error.details.blocked.map((line: { name: string }) => line.name).sort()).toEqual(['NoTrust', 'Unfunded', 'WrongTrust']);

    const prepared = await prepare(run.id, { skipUnpayable: true });
    await owner.ok('POST', `/transactions/${prepared.data.transactions[0].id}/submit`, signed(prepared.data));
    let request = await owner.ok('GET', `/payment-requests/${run.id}`);
    expect(request.status).toBe('partially_completed');
    const lines = Object.fromEntries(request.lines.map((line: { payeeName: string }) => [line.payeeName, line]));
    expect(lines.Ada.status).toBe('paid');
    expect(lines.NoTrust).toMatchObject({ status: 'failed', receiptId: null });
    expect(lines.NoTrust.failureReason).toMatch(/USDC/);
    expect((await owner.ok('GET', `/payrolls/${run.payrollId}`)).status).toBe('partially_completed');

    await send(noTrust, [Operation.changeTrust({ asset: usdc })]);
    const retry = await prepare(run.id, { skipUnpayable: true });
    expect(retry.data.transactions[0].payments).toBe(1);
    await owner.ok('POST', `/transactions/${retry.data.transactions[0].id}/submit`, signed(retry.data));
    request = await owner.ok('GET', `/payment-requests/${run.id}`);
    expect(request.status).toBe('partially_completed');
    expect(await balance(noTrust.publicKey())).toBe('100.0000000');
    expect(await balance(ada.publicKey())).toBe('225.5000000');
  });

  it('records a transaction that fails on the ledger as failed, then retries it', async () => {
    const run = await approvedPayroll([people.Ben, people.Chi]);
    const prepared = await prepare(run.id);
    // Chi drops the trustline after preparation, so the network itself rejects the batch.
    await send(chi, [Operation.changeTrust({ asset: usdc, limit: '0' })]);
    const result = await owner.ok('POST', `/transactions/${prepared.data.transactions[0].id}/submit`, signed(prepared.data));
    expect(result).toMatchObject({ status: 'failed', paymentStatus: 'failed' });
    const request = await owner.ok('GET', `/payment-requests/${run.id}`);
    const lines = Object.fromEntries(request.lines.map((line: { payeeName: string }) => [line.payeeName, line]));
    expect(lines.Chi.failureReason).toMatch(/not set up to receive/);
    expect(lines.Ben.failureReason).toMatch(/another payment in the same batch/);
    expect(await balance(ben.publicKey())).toBe('100.0000000');
    expect(request.lines.every((line: { receiptId: null }) => line.receiptId === null)).toBe(true);

    await send(chi, [Operation.changeTrust({ asset: usdc })]);
    const retry = await prepare(run.id);
    expect(retry.data.transactions[0].hash).not.toBe(prepared.data.transactions[0].hash);
    await owner.ok('POST', `/transactions/${retry.data.transactions[0].id}/submit`, signed(retry.data));
    expect((await owner.ok('GET', `/payment-requests/${run.id}`)).status).toBe('completed');
    expect(await balance(ben.publicKey())).toBe('200.0000000');
  });

  it('notices a payment that was signed here but sent from somewhere else', async () => {
    const run = await approvedPayroll([people.Chi]);
    const prepared = await prepare(run.id);
    await server.submitTransaction(TransactionBuilder.fromXDR(signed(prepared.data).signedXdr, passphrase));
    // Trying to prepare again must find the money already moved, not build a second payment.
    expect((await prepare(run.id)).status).toBe(409);
    expect((await owner.ok('GET', `/payment-requests/${run.id}`)).status).toBe('completed');
    expect(await balance(chi.publicKey())).toBe('200.0000000');
  });

  it('replaces a transaction whose sequence number was used up', async () => {
    const run = await approvedPayroll([people.Chi]);
    const prepared = await prepare(run.id);
    await send(treasury, [Operation.bumpSequence({ bumpTo: '0' })]);
    const result = await owner.ok('POST', `/transactions/${prepared.data.transactions[0].id}/submit`, signed(prepared.data));
    expect(result).toMatchObject({ status: 'failed', failureCode: 'tx_bad_seq' });
    const retry = await prepare(run.id);
    expect((await owner.ok('POST', `/transactions/${retry.data.transactions[0].id}/submit`, signed(retry.data))).status).toBe('confirmed');
    expect(await balance(chi.publicKey())).toBe('300.0000000');
  });

  it('will not let a payment be withdrawn while a signature could still be used', async () => {
    const run = await approvedPayroll([people.Chi]);
    await prepare(run.id);
    expect((await owner.in('POST', `/payment-requests/${run.id}/reject`, {})).status).toBe(409);
  });

  it('refuses to prepare more than the treasury holds', async () => {
    const { id } = await owner.ok('POST', '/payment-requests', { payeeType: 'employee', payeeId: people.Ada, amount: '50000', currency: 'USDC', purpose: 'Too much' });
    await owner.ok('POST', `/payment-requests/${id}/submit`);
    await owner.ok('POST', `/payment-requests/${id}/approve`, {});
    const reply = await prepare(id);
    expect(reply.error.details.code).toBe('insufficient_funds');
  });

  it('splits large batches at the 100-operation limit', async () => {
    const crew = [];
    for (let start = 0; start < 101; start += 25) {
      crew.push(...await Promise.all(Array.from({ length: Math.min(25, 101 - start) }, (_, index) =>
        owner.ok('POST', '/employees', person(`Crew ${start + index}`, ada.publicKey(), { amount: '1' })))));
    }
    const run = await approvedPayroll(crew.map((member) => member.id));
    const prepared = await prepare(run.id);
    expect(prepared.data.transactions.map((row: { payments: number }) => row.payments)).toEqual([100, 1]);
    const before = Number(await balance(ada.publicKey()));
    for (const [index, row] of prepared.data.transactions.entries()) {
      await owner.ok('POST', `/transactions/${row.id}/submit`, signed(prepared.data, treasury, index));
      const { status } = await owner.ok('GET', `/payment-requests/${run.id}`);
      expect(status).toBe(index ? 'completed' : 'partially_completed');
    }
    expect(Number(await balance(ada.publicKey()))).toBe(before + 101);
  });
});

describe('invoices and XLM', () => {
  it('pays a vendor invoice in XLM exactly once', async () => {
    const vendor = await owner.ok('POST', '/vendors', { name: 'Hosting Ltd', category: 'Infrastructure', walletAddress: noTrust.publicKey() });
    const invoice = await owner.ok('POST', '/invoices', { vendorId: vendor.id, invoiceNumber: 'INV-1', amount: '12.5', currency: 'XLM', dueDate: '2026-12-30', category: 'Infrastructure' });
    const { id } = await owner.ok('POST', `/invoices/${invoice.id}/request-payment`);
    expect((await owner.in('POST', `/invoices/${invoice.id}/request-payment`)).status).toBe(409);
    await owner.ok('POST', `/payment-requests/${id}/approve`, {});
    const prepared = await prepare(id);
    expect((await owner.ok('POST', `/transactions/${prepared.data.transactions[0].id}/submit`, signed(prepared.data))).status).toBe('confirmed');
    expect((await owner.ok('GET', `/invoices/${invoice.id}`)).status).toBe('paid');
    const receipt = (await owner.ok('GET', '/receipts'))[0];
    expect(receipt).toMatchObject({ kind: 'invoice', invoiceNumber: 'INV-1', currency: 'XLM', amount: '12.50' });
  });
});
