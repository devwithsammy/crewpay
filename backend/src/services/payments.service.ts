import { z } from 'zod';
import { MAX_BATCH_LINES, PAYMENT_STATUSES, PAYMENT_TYPES, type PaymentType } from '@crewpay/shared/constants';
import { formatMoney, sumAmounts } from '@crewpay/shared/money';
import { canApprove, outstandingApprovals } from '@crewpay/shared/permissions';
import { User, type PaymentRequestRow } from '../db/models';
import { AppError, badRequest, conflict, forbidden, isDuplicateKey, notFound } from '../http/errors';
import { explorerTxUrl, issuerFor, network } from '../integrations/stellar/network';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Ctx } from './context';
import { reference, sha256 } from './crypto';
import { preflight } from './preflight.service';
import { amount, currency, objectId, optionalText, text } from './validation';

export const individualPaymentInput = z.object({
  payeeType: z.enum(['employee', 'vendor']),
  payeeId: objectId,
  amount,
  currency,
  purpose: text(200),
  category: optionalText(60),
  /** Set after the person has seen the warning about a similar recent payment. */
  confirmDuplicate: z.boolean().default(false),
});
export const decisionInput = z.object({ note: optionalText(500) });
export const paymentQuery = z.object({
  status: z.enum(PAYMENT_STATUSES).optional(),
  type: z.enum(PAYMENT_TYPES).optional(),
});

interface NewRequest {
  type: PaymentType;
  title: string;
  purpose: string;
  category: string;
  currency: 'USDC' | 'XLM';
  lines: { payeeType: 'employee' | 'vendor'; payeeId: unknown; payeeName: string; address: string; amount: string; description: string }[];
  status: 'draft' | 'pending_approval';
  activeKey?: string;
  payrollId?: unknown;
  invoiceId?: unknown;
  idempotencyKey?: string;
}

/** Fingerprint of exactly who is paid what. Approvals are tied to it and execution re-checks it. */
export const contentHash = (request: Pick<PaymentRequestRow, 'currency' | 'network' | 'assetIssuer' | 'lines'>) =>
  sha256(JSON.stringify([
    request.network, request.currency, request.assetIssuer ?? null,
    request.lines.map((line) => [String(line._id), String(line.payeeId), line.address, line.amount]),
  ]));

export async function createPaymentRequest(ctx: Ctx, input: NewRequest): Promise<PaymentRequestRow> {
  assertCan(ctx, 'payments:create');
  if (!input.lines.length) throw badRequest('Add at least one recipient.');
  if (input.lines.length > MAX_BATCH_LINES) throw badRequest(`A batch can have up to ${MAX_BATCH_LINES} recipients.`);
  if (input.idempotencyKey) {
    const existing = await repo.paymentRequests.findOne(ctx.orgId, { idempotencyKey: input.idempotencyKey });
    if (existing) return existing;
  }
  try {
    const request = await repo.paymentRequests.create(ctx.orgId, {
      ...input,
      reference: reference('PAY'),
      network: network().id,
      assetIssuer: issuerFor(input.currency),
      total: sumAmounts(input.lines.map((line) => line.amount)),
      policy: ctx.org.approvalPolicy,
      initiatedBy: ctx.actor.id,
      origin: ctx.origin,
      ...(input.status === 'pending_approval' && { submittedAt: new Date() }),
    }) as PaymentRequestRow;
    await recordAudit(ctx, {
      action: input.status === 'draft' ? 'payment.drafted' : 'payment.submitted', resourceType: 'payment', resourceId: request._id,
      summary: `${input.status === 'draft' ? 'Drafted' : 'Submitted'} ${request.title} (${formatMoney(request.total, request.currency)}) ${input.status === 'draft' ? '' : 'for approval'}`.trim(),
      metadata: { reference: request.reference, recipients: request.lines.length, total: request.total, currency: request.currency },
    });
    return request;
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    const existing = input.idempotencyKey && await repo.paymentRequests.findOne(ctx.orgId, { idempotencyKey: input.idempotencyKey });
    if (existing) return existing;
    throw conflict('A payment for this is already in progress or completed.', 'duplicate_payment');
  }
}

export async function createIndividualPayment(ctx: Ctx, input: z.infer<typeof individualPaymentInput>, idempotencyKey?: string) {
  assertCan(ctx, 'payments:create');
  if (idempotencyKey) {
    const existing = await repo.paymentRequests.findOne(ctx.orgId, { idempotencyKey });
    if (existing) return existing;
  }
  const payee = input.payeeType === 'employee'
    ? await repo.employees.findById(ctx.orgId, input.payeeId).then((row) => row && { name: row.fullName, status: row.status, walletAddress: row.walletAddress, category: 'Contractors' })
    : await repo.vendors.findById(ctx.orgId, input.payeeId).then((row) => row && { name: row.name, status: row.status, walletAddress: row.walletAddress, category: row.category });
  if (!payee) throw notFound(input.payeeType === 'employee' ? 'Employee' : 'Vendor');
  if (payee.status !== 'active') throw badRequest(`${payee.name} is inactive. Reactivate them before paying.`);
  if (!payee.walletAddress) throw badRequest(`${payee.name} has no Stellar wallet address yet.`);
  if (!input.confirmDuplicate) {
    const similar = await repo.paymentRequests.findOne(ctx.orgId, {
      status: { $nin: ['rejected', 'failed'] }, currency: input.currency, createdAt: { $gt: new Date(Date.now() - 7 * 86_400_000) },
      lines: { $elemMatch: { payeeId: input.payeeId, amount: input.amount } },
    });
    // A double click can get here before its twin was saved. That is the same request, not a second payment.
    if (similar && idempotencyKey && similar.idempotencyKey === idempotencyKey) return similar;
    if (similar) {
      throw conflict(
        `${payee.name} already has a ${formatMoney(input.amount, input.currency)} payment from the last 7 days (${similar.reference}). Confirm if you want to pay again.`,
        'possible_duplicate', { reference: similar.reference, id: String(similar._id), status: similar.status },
      );
    }
  }
  return createPaymentRequest(ctx, {
    type: 'individual', status: 'draft', title: `Payment to ${payee.name}`, purpose: input.purpose,
    category: input.category ?? payee.category, currency: input.currency, idempotencyKey,
    lines: [{ payeeType: input.payeeType, payeeId: input.payeeId, payeeName: payee.name, address: payee.walletAddress, amount: input.amount, description: input.purpose }],
  });
}

/** Payrolls and invoices mirror the status of the request that settles them. */
export async function syncSource(orgId: string, request: PaymentRequestRow) {
  if (request.payrollId) {
    const executed = request.status === 'completed' || request.status === 'partially_completed';
    await repo.payrolls.update(orgId, { _id: request.payrollId }, { status: request.status, ...(executed && { executedAt: request.completedAt ?? new Date() }) });
    // Rejected payrolls release their employees so a corrected run can be created.
    if (request.status === 'rejected') await repo.payrollItems.updateMany(orgId, { payrollId: request.payrollId }, { $unset: { activeKey: 1 } });
  }
  if (request.invoiceId) {
    const status = request.status === 'completed' ? 'paid'
      : request.status === 'rejected' ? 'rejected'
        : request.status === 'pending_approval' || request.status === 'draft' ? 'pending_approval' : 'approved';
    await repo.invoices.update(orgId, { _id: request.invoiceId }, { status, ...(status === 'paid' && { paidAt: request.completedAt ?? new Date() }) });
  }
}

export async function findRequest(ctx: Ctx, id: string) {
  const request = await repo.paymentRequests.findById(ctx.orgId, id) as PaymentRequestRow | null;
  if (!request) throw notFound('Payment');
  return request;
}

const LOCK_MS = 60_000;

/** Serialises work that could change whether, or how, a request is paid. */
export async function withLock<T>(ctx: Ctx, id: string, work: () => Promise<T>): Promise<T> {
  const locked = await repo.paymentRequests.update(
    ctx.orgId,
    { _id: id, $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: null }, { lockedUntil: { $lt: new Date() } }] },
    { lockedUntil: new Date(Date.now() + LOCK_MS) },
  );
  if (!locked) throw conflict('Someone else is working on this payment right now. Try again in a moment.');
  try {
    return await work();
  } finally {
    await repo.paymentRequests.update(ctx.orgId, { _id: id }, { $unset: { lockedUntil: 1 } });
  }
}

export async function submitForApproval(ctx: Ctx, id: string) {
  assertCan(ctx, 'payments:create');
  await findRequest(ctx, id);
  const request = await repo.paymentRequests.update(ctx.orgId, { _id: id, status: 'draft' }, {
    status: 'pending_approval', submittedAt: new Date(), policy: ctx.org.approvalPolicy,
  }) as PaymentRequestRow | null;
  if (!request) throw conflict('This payment has already been submitted.');
  await syncSource(ctx.orgId, request);
  await recordAudit(ctx, { action: 'payment.submitted', resourceType: 'payment', resourceId: id, summary: `Submitted ${request.title} (${formatMoney(request.total, request.currency)}) for approval` });
  return request;
}

/** Why this person cannot approve, or null if they can. */
function approvalBlock(ctx: Ctx, request: PaymentRequestRow): string | null {
  if (!canApprove(ctx.role, request.policy.mode)) return 'Your role cannot approve this payment.';
  if (String(request.initiatedBy) === ctx.actor.id && !(ctx.role === 'owner' && request.policy.allowOwnerSelfApproval)) {
    return 'Someone else needs to approve a payment you created.';
  }
  return null;
}

export async function approveRequest(ctx: Ctx, id: string, { note }: z.infer<typeof decisionInput>) {
  // Approval is a human act. The agent has no tool for it, and this refuses even if one were added.
  if (ctx.origin === 'agent') throw forbidden('Payments can only be approved by a person.');
  const request = await findRequest(ctx, id);
  if (request.status !== 'pending_approval') throw conflict('This payment is not waiting for approval.');
  const blocked = approvalBlock(ctx, request);
  if (blocked) throw forbidden(blocked);
  try {
    await repo.approvals.create(ctx.orgId, {
      paymentRequestId: id, userId: ctx.actor.id, userName: ctx.actor.name, role: ctx.role, decision: 'approved', note, contentHash: contentHash(request),
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw conflict('You have already approved this payment.');
  }
  await recordAudit(ctx, {
    action: 'payment.approved', resourceType: 'payment', resourceId: id,
    summary: `Approved ${request.title} (${formatMoney(request.total, request.currency)})`, metadata: { reference: request.reference, note },
  });
  const given = await repo.approvals.find(ctx.orgId, { paymentRequestId: id, decision: 'approved' });
  if (!outstandingApprovals(request.policy.mode, given.map((approval) => approval.role)).length) {
    const approved = await repo.paymentRequests.update(ctx.orgId, { _id: id, status: 'pending_approval' }, { status: 'approved', approvedAt: new Date() }) as PaymentRequestRow | null;
    if (approved) await syncSource(ctx.orgId, approved);
  }
  return findRequest(ctx, id);
}

export async function rejectRequest(ctx: Ctx, id: string, { note }: z.infer<typeof decisionInput>) {
  const request = await findRequest(ctx, id);
  const isInitiator = String(request.initiatedBy) === ctx.actor.id;
  if (!canApprove(ctx.role, request.policy.mode) && !isInitiator) throw forbidden();
  const rejected = await withLock(ctx, id, async () => {
    // A prepared transaction may already carry a signature somewhere, so it must lapse before we let go.
    const live = await repo.transactions.count(ctx.orgId, { paymentRequestId: id, status: { $in: ['awaiting_signature', 'submitting', 'submitted'] } });
    if (live) throw conflict('A transaction for this payment is open for signing. Wait for it to settle or expire, then try again.');
    return repo.paymentRequests.update(
      ctx.orgId, { _id: id, status: { $in: ['draft', 'pending_approval', 'approved', 'failed'] } },
      { $set: { status: 'rejected', ...(note && { rejectionReason: note }) }, $unset: { activeKey: 1 } },
    ) as Promise<PaymentRequestRow | null>;
  });
  if (!rejected) throw conflict('This payment can no longer be rejected.');
  await syncSource(ctx.orgId, rejected);
  await repo.approvals.create(ctx.orgId, {
    paymentRequestId: id, userId: ctx.actor.id, userName: ctx.actor.name, role: ctx.role, decision: 'rejected', note, contentHash: contentHash(rejected),
  });
  await recordAudit(ctx, {
    action: 'payment.rejected', resourceType: 'payment', resourceId: id,
    summary: `${isInitiator ? 'Withdrew' : 'Rejected'} ${rejected.title}`, metadata: { reference: rejected.reference, note },
  });
  return rejected;
}

export async function requestDto(ctx: Ctx, request: PaymentRequestRow) {
  const [decisions, attempts, initiator, receipts] = await Promise.all([
    repo.approvals.find(ctx.orgId, { paymentRequestId: request._id }, { sort: { createdAt: 1 } }),
    repo.transactions.find(ctx.orgId, { paymentRequestId: request._id }, { select: '-signedXdr -unsignedXdr -operations' }),
    User.findById(request.initiatedBy).select('name').lean(),
    repo.receipts.find(ctx.orgId, { paymentRequestId: request._id }, { select: 'lineId number' }),
  ]);
  const approvedBy = decisions.filter((row) => row.decision === 'approved');
  const mine = approvedBy.some((row) => String(row.userId) === ctx.actor.id);
  const pending = request.status === 'pending_approval';
  return {
    id: String(request._id), reference: request.reference, type: request.type, title: request.title, purpose: request.purpose,
    category: request.category, status: request.status, currency: request.currency, assetIssuer: request.assetIssuer ?? null,
    network: network().label, total: request.total, origin: request.origin, createdAt: request.createdAt,
    approvedAt: request.approvedAt ?? null, completedAt: request.completedAt ?? null, rejectionReason: request.rejectionReason ?? null,
    payrollId: request.payrollId ? String(request.payrollId) : null, invoiceId: request.invoiceId ? String(request.invoiceId) : null,
    initiatedBy: initiator?.name ?? 'Unknown',
    policyMode: request.policy.mode,
    outstandingApprovals: pending ? outstandingApprovals(request.policy.mode, approvedBy.map((row) => row.role)) : [],
    canApprove: pending && !mine && !approvalBlock(ctx, request),
    approvalBlockedReason: pending ? (mine ? 'You have approved this. Waiting for the others.' : approvalBlock(ctx, request)) : null,
    decisions: decisions.map((row) => ({ name: row.userName, role: row.role, decision: row.decision, note: row.note ?? null, at: row.createdAt })),
    lines: request.lines.map((line) => {
      const receipt = receipts.find((row) => String(row.lineId) === String(line._id));
      return {
        id: String(line._id), payeeType: line.payeeType, payeeId: String(line.payeeId), payeeName: line.payeeName, address: line.address, amount: line.amount,
        description: line.description, status: line.status, failureReason: line.failureReason ?? null,
        receiptId: receipt ? String(receipt._id) : null, receiptNumber: receipt?.number ?? null,
      };
    }),
    transactions: attempts.map((row) => ({
      id: String(row._id), hash: row.hash, status: row.status, failureMessage: row.failureMessage ?? null, ledger: row.ledger ?? null,
      feeCharged: row.feeCharged ?? null, maxFee: row.maxFee, total: row.total, validUntil: row.validUntil, confirmedAt: row.confirmedAt ?? null,
      // Only a submitted transaction is on the ledger; linking earlier would imply it exists there.
      explorerUrl: row.status === 'confirmed' || row.ledger ? explorerTxUrl(row.hash) : null,
    })),
  };
}
export type PaymentRequestDto = Awaited<ReturnType<typeof requestDto>>;

export async function getRequest(ctx: Ctx, id: string) {
  assertCan(ctx, 'finance:view');
  return requestDto(ctx, await findRequest(ctx, id));
}

export async function listRequests(ctx: Ctx, query: z.infer<typeof paymentQuery>) {
  assertCan(ctx, 'finance:view');
  const rows = await repo.paymentRequests.find(ctx.orgId, {
    ...(query.status && { status: query.status }), ...(query.type && { type: query.type }),
  }, { limit: 200 }) as PaymentRequestRow[];
  return rows.map((row) => ({
    id: String(row._id), reference: row.reference, type: row.type, title: row.title, status: row.status, currency: row.currency,
    total: row.total, recipients: row.lines.length, paid: row.lines.filter((line) => line.status === 'paid').length,
    origin: row.origin, createdAt: row.createdAt, completedAt: row.completedAt ?? null,
  }));
}

export async function preflightRequest(ctx: Ctx, id: string) {
  assertCan(ctx, 'finance:view');
  const request = await findRequest(ctx, id);
  const unpaid = request.lines.filter((line) => line.status !== 'paid');
  if (!unpaid.length) throw new AppError(409, 'nothing_to_pay', 'Everyone on this payment has been paid.');
  return preflight(ctx, request.currency, unpaid.map((line) => ({ id: String(line._id), name: line.payeeName, address: line.address, amount: line.amount })));
}
