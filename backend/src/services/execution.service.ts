import { z } from 'zod';
import { MAX_OPS_PER_TX, PAYROLL_CATEGORY } from '@crewpay/shared/constants';
import { formatMoney, fromStroops, sumAmounts } from '@crewpay/shared/money';
import type { PaymentRequestRow, TransactionRow } from '../db/models';
import { badRequest, conflict, forbidden, isDuplicateKey, notFound } from '../http/errors';
import * as gateway from '../integrations/stellar/gateway';
import { describeOperationCode, describeTransactionCode } from '../integrations/stellar/messages';
import { network } from '../integrations/stellar/network';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Ctx } from './context';
import { contentHash, findRequest, syncSource, withLock } from './payments.service';
import { checkFunds, checkRecipients } from './preflight.service';
import { issueReceipts } from './receipts.service';
import { objectId } from './validation';

/**
 * How a payment is executed without ever paying twice:
 *
 *  1. `prepare` builds the exact transaction and stores its hash BEFORE anyone signs. The hash commits to
 *     every recipient, amount, memo and the expiry time.
 *  2. The treasury wallet signs in the browser. CrewPay never sees a secret key.
 *  3. `submit` accepts only a signature over that stored hash, then sends it to the network.
 *  4. Success is recorded only from a separate ledger lookup by hash, never from the submit response.
 *  5. A recipient can be put in a new transaction only once every earlier one is provably dead: not on the
 *     ledger, and either expired or superseded by the account's sequence number.
 */
const SIGNING_WINDOW_MS = 10 * 60_000;
const LIVE = ['awaiting_signature', 'submitting', 'submitted'] as const;

export const prepareInput = z.object({
  walletId: objectId,
  /** Pay everyone who can be paid and mark the rest as failed, with the reason. */
  skipUnpayable: z.boolean().default(false),
});
export const submitInput = z.object({ signedXdr: z.string().min(1).max(200_000) });

const preparedDto = (row: TransactionRow) => ({
  id: String(row._id), xdr: row.unsignedXdr, hash: row.hash, sourceAddress: row.sourceAddress, total: row.total, currency: row.currency,
  payments: row.operations.length, maxFee: row.maxFee, memo: row.memo, validUntil: row.validUntil, status: row.status,
});

const loadTransaction = async (ctx: Ctx, id: string) => {
  const row = await repo.transactions.findById(ctx.orgId, id) as TransactionRow | null;
  if (!row) throw notFound('Transaction');
  return row;
};

export async function prepareExecution(ctx: Ctx, requestId: string, input: z.infer<typeof prepareInput>) {
  assertCan(ctx, 'payments:execute');
  if (ctx.origin === 'agent') throw forbidden('Payments can only be executed by a person.');
  await findRequest(ctx, requestId);
  const wallet = await repo.wallets.findById(ctx.orgId, input.walletId);
  if (!wallet || wallet.network !== network().id) throw badRequest('Choose a connected treasury wallet.');

  return withLock(ctx, requestId, async () => {
    // Settle what is already out there before considering anything new.
    const earlier = await repo.transactions.find(ctx.orgId, { paymentRequestId: requestId, status: { $in: [...LIVE] } }, { sort: { sequence: 1 } }) as TransactionRow[];
    const live: TransactionRow[] = [];
    for (const attempt of earlier) {
      const current = await reconcile(ctx, attempt);
      if ((LIVE as readonly string[]).includes(current.status)) live.push(current);
    }
    if (live.some((attempt) => attempt.status !== 'awaiting_signature')) {
      throw conflict('A transaction for this payment is still being confirmed. Wait for the result before sending anything else.', 'confirmation_pending');
    }
    if (live.length) {
      if (live[0].sourceAddress !== wallet.address) {
        throw conflict(`This payment is already open for signing with another wallet. It expires at ${live[0].validUntil.toISOString()}.`, 'signing_open');
      }
      return { transactions: live.map(preparedDto), networkPassphrase: network().passphrase };
    }

    const request = await findRequest(ctx, requestId);
    if (!['approved', 'failed', 'partially_completed'].includes(request.status)) {
      throw conflict(request.status === 'completed' ? 'This payment is already complete.' : 'This payment has not been approved yet.');
    }
    if (request.network !== network().id) throw conflict('This payment was approved for a different Stellar network.');
    const approvals = await repo.approvals.find(ctx.orgId, { paymentRequestId: requestId, decision: 'approved' });
    if (!approvals.length || approvals.some((approval) => approval.contentHash !== contentHash(request))) {
      throw conflict('The payment no longer matches what was approved.', 'approval_mismatch');
    }

    const unpaid = request.lines.filter((line) => line.status !== 'paid');
    const checks = await checkRecipients(request.currency, unpaid.map((line) => ({ id: String(line._id), name: line.payeeName, address: line.address, amount: line.amount })));
    const blocked = checks.filter((check) => !check.ok);
    const payable = checks.filter((check) => check.ok);
    if (blocked.length && (!input.skipUnpayable || !payable.length)) {
      throw badRequest(
        payable.length ? `${blocked.length} of ${checks.length} recipients cannot be paid yet.` : 'None of the recipients can be paid yet.',
        { code: 'recipients_blocked', blocked, payable: payable.length },
      );
    }
    const funds = await checkFunds(wallet.address, request.currency, payable.map((line) => line.amount));
    if (funds.problems.length) throw badRequest(funds.problems.join(' '), { code: 'insufficient_funds', funds });

    const [account, ledgerTime, fee] = await Promise.all([gateway.loadAccount(wallet.address), gateway.latestLedgerTime(), gateway.feePerOperation()]);
    const validUntil = new Date(Math.floor((ledgerTime.getTime() + SIGNING_WINDOW_MS) / 1000) * 1000);
    let sequence = account!.sequence;
    const prepared: TransactionRow[] = [];
    for (let start = 0; start < payable.length; start += MAX_OPS_PER_TX) {
      const batch = payable.slice(start, start + MAX_OPS_PER_TX);
      const built = gateway.buildPaymentTransaction({
        source: wallet.address, sequence, currency: request.currency, feePerOperation: fee, validUntil, memo: request.reference,
        operations: batch.map((line) => ({ destination: line.address, amount: line.amount })),
      });
      sequence = built.sequence;
      prepared.push(await repo.transactions.create(ctx.orgId, {
        paymentRequestId: requestId, network: network().id, sourceAddress: wallet.address, sequence: built.sequence, hash: built.hash,
        unsignedXdr: built.xdr, memo: request.reference, validUntil, currency: request.currency, status: 'awaiting_signature', preparedBy: ctx.actor.id,
        total: sumAmounts(batch.map((line) => line.amount)), maxFee: fromStroops(BigInt(fee) * BigInt(batch.length)),
        operations: batch.map((line) => ({ lineId: line.id, payeeName: line.name, destination: line.address, amount: line.amount })),
      }) as TransactionRow);
    }
    if (blocked.length) {
      for (const line of blocked) await setLines(ctx, requestId, [line.id], { status: 'failed', failureReason: line.problem! });
    }
    await recordAudit(ctx, {
      action: 'payment.prepared', resourceType: 'payment', resourceId: requestId,
      summary: `Prepared ${request.title} for signing`, metadata: { hashes: prepared.map((row) => row.hash), skipped: blocked.map((line) => line.name) },
    });
    return { transactions: prepared.map(preparedDto), networkPassphrase: network().passphrase };
  });
}

type LineState = { status: 'unpaid' | 'processing' | 'paid' | 'failed'; failureReason?: string; transactionId?: unknown };

/** Never moves a line away from `paid`. */
function setLines(ctx: Ctx, requestId: unknown, lineIds: string[], state: LineState) {
  const set: Record<string, unknown> = { 'lines.$[line].status': state.status };
  if (state.failureReason) set['lines.$[line].failureReason'] = state.failureReason;
  if (state.transactionId) set['lines.$[line].transactionId'] = state.transactionId;
  return repo.paymentRequests.update(
    ctx.orgId, { _id: requestId as string },
    { $set: set, ...(!state.failureReason && { $unset: { 'lines.$[line].failureReason': 1 } }) },
    [{ 'line._id': { $in: lineIds }, 'line.status': { $ne: 'paid' } }],
  );
}

/** Derives the request's status from its recipients, so a partial failure can never read as success. */
async function refreshRequestStatus(ctx: Ctx, requestId: string) {
  const request = await findRequest(ctx, requestId);
  const count = (status: string) => request.lines.filter((line) => line.status === status).length;
  const paid = count('paid');
  const status = paid === request.lines.length ? 'completed'
    : count('processing') ? 'processing'
      : paid ? 'partially_completed'
        : count('failed') ? 'failed' : 'approved';
  const updated = await repo.paymentRequests.update(
    ctx.orgId, { _id: requestId, status: { $nin: ['rejected', 'completed', 'draft', 'pending_approval'] } },
    { status, ...(status === 'completed' && { completedAt: new Date() }) },
  ) as PaymentRequestRow | null;
  if (updated) await syncSource(ctx.orgId, updated);
}

const lineIds = (row: TransactionRow) => row.operations.map((operation) => String(operation.lineId));

export async function submitSigned(ctx: Ctx, transactionId: string, { signedXdr }: z.infer<typeof submitInput>) {
  assertCan(ctx, 'payments:execute');
  if (ctx.origin === 'agent') throw forbidden('Payments can only be executed by a person.');
  const row = await loadTransaction(ctx, transactionId);
  // Pressing the button twice, or retrying after a lost response, just reports the current state.
  if (row.status !== 'awaiting_signature') return transactionResult(ctx, await reconcile(ctx, row));

  const account = await gateway.loadAccount(row.sourceAddress);
  const signed = gateway.inspectSignedTransaction(signedXdr, account?.signers ?? [row.sourceAddress]);
  if (!signed) throw badRequest('That is not a signed Stellar transaction for this network.');
  if (signed.hash !== row.hash) throw badRequest('The signed transaction is not the one that was approved. Nothing was sent.', { code: 'transaction_mismatch' });
  if (!signed.signedBy.length) throw badRequest('This transaction was not signed by the treasury wallet. Nothing was sent.');

  const claimed = await repo.transactions.update(ctx.orgId, { _id: transactionId, status: 'awaiting_signature' }, {
    status: 'submitting', signedXdr, submittedAt: new Date(), submittedBy: ctx.actor.id,
  }) as TransactionRow | null;
  if (!claimed) return transactionResult(ctx, await loadTransaction(ctx, transactionId));
  await setLines(ctx, row.paymentRequestId, lineIds(row), { status: 'processing', transactionId: row._id });
  await refreshRequestStatus(ctx, String(row.paymentRequestId));
  await recordAudit(ctx, {
    action: 'payment.submitted_to_network', resourceType: 'payment', resourceId: row.paymentRequestId,
    summary: `Sent ${formatMoney(row.total, row.currency)} to Stellar for ${row.operations.length} ${row.operations.length === 1 ? 'recipient' : 'recipients'}`, metadata: { hash: row.hash },
  });

  const outcome = await gateway.submitTransaction(signedXdr);
  if (outcome.kind === 'rejected') return transactionResult(ctx, await handleRejection(ctx, claimed, outcome));
  await repo.transactions.update(ctx.orgId, { _id: transactionId, status: 'submitting' }, { status: 'submitted' });
  let current = await loadTransaction(ctx, transactionId);
  for (let attempt = 0; attempt < 4 && current.status === 'submitted'; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500));
    current = await reconcile(ctx, current);
  }
  return transactionResult(ctx, current);
}

async function handleRejection(ctx: Ctx, row: TransactionRow, outcome: { code: string; operationCodes: string[] }): Promise<TransactionRow> {
  const reasons = row.operations.map((_, index) => {
    const code = outcome.operationCodes[index];
    return code && code !== 'op_success' ? describeOperationCode(code) : null;
  });
  const failureMessage = describeTransactionCode(outcome.code);
  await repo.transactions.update(ctx.orgId, { _id: row._id, status: 'submitting' }, { status: 'submitted', failureCode: outcome.code, failureMessage });
  const settled = await reconcile(ctx, await loadTransaction(ctx, String(row._id)), reasons);
  if (settled.status !== 'submitted') return settled;
  // Turned away at the door but still valid: the same transaction may be signed and sent again, and only that one.
  await repo.transactions.update(ctx.orgId, { _id: row._id, status: 'submitted' }, { status: 'awaiting_signature' });
  await setLines(ctx, row.paymentRequestId, lineIds(row), { status: 'unpaid' });
  await refreshRequestStatus(ctx, String(row.paymentRequestId));
  return loadTransaction(ctx, String(row._id));
}

/** Brings one attempt up to date with the ledger. Safe to call at any time, any number of times. */
export async function reconcile(ctx: Ctx, row: TransactionRow, reasons: (string | null)[] = []): Promise<TransactionRow> {
  if (row.status === 'confirmed') {
    if (!row.finalizedAt) await finalize(ctx, row);
    return loadTransaction(ctx, String(row._id));
  }
  if (row.status === 'failed' || row.status === 'expired') return row;

  // Order matters: read the clock and sequence first, then look for the hash. If the hash is still missing
  // afterwards, it cannot have landed in a ledger the first two reads already covered.
  const [ledgerTime, account] = await Promise.all([gateway.latestLedgerTime(), gateway.loadAccount(row.sourceAddress)]);
  const found = await gateway.findTransaction(row.hash);

  if (found?.successful) {
    await repo.transactions.update(ctx.orgId, { _id: row._id, status: { $in: [...LIVE] } }, {
      $set: { status: 'confirmed', ledger: found.ledger, feeCharged: found.feeCharged, confirmedAt: found.createdAt },
      $unset: { failureCode: 1, failureMessage: 1 },
    });
    await finalize(ctx, await loadTransaction(ctx, String(row._id)));
    return loadTransaction(ctx, String(row._id));
  }

  const expired = ledgerTime.getTime() > row.validUntil.getTime();
  const superseded = Boolean(account) && BigInt(account!.sequence) >= BigInt(row.sequence);
  if (!found && !expired && !superseded) return row;

  const wasSent = row.status !== 'awaiting_signature';
  const failureCode = found ? row.failureCode ?? 'tx_failed' : superseded ? 'tx_bad_seq' : 'tx_too_late';
  const failureMessage = describeTransactionCode(failureCode);
  const settled = await repo.transactions.update(ctx.orgId, { _id: row._id, status: { $in: [...LIVE] } }, {
    status: found || wasSent ? 'failed' : 'expired', failureCode, failureMessage, ...(found && { ledger: found.ledger, feeCharged: found.feeCharged }),
  });
  if (settled) {
    const ids = lineIds(row);
    if (found || wasSent) {
      // Everything in one transaction succeeds or fails together, so name the culprit and explain the rest.
      const anyReason = reasons.some(Boolean);
      for (const [index, id] of ids.entries()) {
        await setLines(ctx, row.paymentRequestId, [id], {
          status: 'failed',
          failureReason: reasons[index] ?? (anyReason ? 'Not sent, because another payment in the same batch failed.' : failureMessage),
        });
      }
      await recordAudit(ctx, {
        action: 'payment.failed', resourceType: 'payment', resourceId: row.paymentRequestId,
        summary: `Payment attempt failed: ${failureMessage}`, metadata: { hash: row.hash, code: failureCode },
      });
    } else {
      await setLines(ctx, row.paymentRequestId, ids, { status: 'unpaid' });
    }
    await refreshRequestStatus(ctx, String(row.paymentRequestId));
  }
  return loadTransaction(ctx, String(row._id));
}

/** Writes the books for a confirmed transaction. Every step is idempotent, so an interrupted run can resume. */
async function finalize(ctx: Ctx, row: TransactionRow) {
  const ids = lineIds(row);
  await setLines(ctx, row.paymentRequestId, ids, { status: 'paid', transactionId: row._id });
  const request = await findRequest(ctx, String(row.paymentRequestId));
  const lines = request.lines.filter((line) => ids.includes(String(line._id)));
  await issueReceipts(ctx, request, row, lines);
  for (const line of lines) {
    try {
      await repo.expenses.create(ctx.orgId, {
        source: 'onchain', type: request.type, category: request.type === 'payroll' ? request.category || PAYROLL_CATEGORY : request.category,
        description: line.description, payeeName: line.payeeName, amount: line.amount, currency: request.currency, date: row.confirmedAt,
        transactionId: row._id, lineId: line._id, paymentRequestId: request._id,
        ...(line.payeeType === 'employee' ? { employeeId: line.payeeId } : { vendorId: line.payeeId }),
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }
  await refreshRequestStatus(ctx, String(request._id));
  const first = await repo.transactions.update(ctx.orgId, { _id: row._id, finalizedAt: { $exists: false } }, { finalizedAt: new Date() });
  if (first) {
    await recordAudit(ctx, {
      action: 'payment.confirmed', resourceType: 'payment', resourceId: request._id,
      summary: `${request.title}: ${formatMoney(row.total, row.currency)} confirmed on Stellar`, metadata: { hash: row.hash, ledger: row.ledger, fee: row.feeCharged },
    });
  }
}

async function transactionResult(ctx: Ctx, row: TransactionRow) {
  const request = await findRequest(ctx, String(row.paymentRequestId));
  return {
    id: String(row._id), hash: row.hash, status: row.status, ledger: row.ledger ?? null, feeCharged: row.feeCharged ?? null,
    failureCode: row.failureCode ?? null, failureMessage: row.failureMessage ?? null, paymentRequestId: String(row.paymentRequestId), paymentStatus: request.status,
  };
}

/** Checks the ledger for every open attempt of a request; used by the UI while confirmation is pending. */
export async function refreshRequest(ctx: Ctx, requestId: string) {
  assertCan(ctx, 'finance:view');
  await findRequest(ctx, requestId);
  const open = await repo.transactions.find(ctx.orgId, {
    paymentRequestId: requestId,
    $or: [{ status: { $in: ['awaiting_signature', 'submitted'] } }, { status: 'submitting', submittedAt: { $lt: new Date(Date.now() - 45_000) } }, { status: 'confirmed', finalizedAt: { $exists: false } }],
  }) as TransactionRow[];
  for (const attempt of open) await reconcile(ctx, attempt);
}
