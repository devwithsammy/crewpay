import { z } from 'zod';
import { CATEGORIES, INVOICE_STATUSES } from '@crewpay/shared/constants';
import type { InvoiceRow, VendorRow } from '../db/models';
import { badRequest, conflict, isDuplicateKey, notFound } from '../http/errors';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Ctx } from './context';
import { createPaymentRequest } from './payments.service';
import { amount, currency, objectId, optionalText, text } from './validation';

const day = z.iso.date('Choose a date').transform((value) => new Date(`${value}T00:00:00.000Z`));

export const invoiceInput = z.object({
  vendorId: objectId,
  invoiceNumber: text(60),
  amount,
  currency,
  issueDate: z.union([z.literal(''), day]).nullish().transform((value) => value || undefined),
  dueDate: day,
  description: optionalText(500),
  category: z.enum(CATEGORIES),
  attachmentId: objectId.nullish().transform((value) => value || undefined),
});
export const invoiceQuery = z.object({
  status: z.enum([...INVOICE_STATUSES, 'overdue', 'unpaid']).optional(),
  vendorId: objectId.optional(),
});

/** Overdue is a fact about today, so it is derived rather than stored. */
export const isOverdue = (invoice: Pick<InvoiceRow, 'status' | 'dueDate'>, now = new Date()) =>
  invoice.status !== 'paid' && invoice.status !== 'rejected' && invoice.dueDate.getTime() + 86_400_000 <= now.getTime();

const invoiceDto = (row: InvoiceRow, vendor?: VendorRow | null) => ({
  id: String(row._id), invoiceNumber: row.invoiceNumber, vendorId: String(row.vendorId), vendorName: vendor?.name ?? 'Unknown vendor',
  vendorWallet: vendor?.walletAddress ?? null, amount: row.amount, currency: row.currency, issueDate: row.issueDate ?? null, dueDate: row.dueDate,
  description: row.description ?? null, category: row.category, status: row.status, overdue: isOverdue(row),
  attachmentId: row.attachmentId ? String(row.attachmentId) : null, paymentRequestId: row.paymentRequestId ? String(row.paymentRequestId) : null,
  paidAt: row.paidAt ?? null, createdAt: row.createdAt, origin: row.origin,
});

const findInvoice = async (ctx: Ctx, id: string) => {
  const invoice = await repo.invoices.findById(ctx.orgId, id) as InvoiceRow | null;
  if (!invoice) throw notFound('Invoice');
  return invoice;
};
const duplicate = () => conflict('This vendor already has an invoice with that number.', 'duplicate_invoice');

export async function listInvoices(ctx: Ctx, query: z.infer<typeof invoiceQuery> = {}) {
  assertCan(ctx, 'finance:view');
  const { status, vendorId } = query;
  const stored = status && status !== 'overdue' && status !== 'unpaid' ? { status }
    : status ? { status: { $nin: ['paid' as const, 'rejected' as const] } } : {};
  const [rows, vendors] = await Promise.all([
    repo.invoices.find(ctx.orgId, { ...stored, ...(vendorId && { vendorId }) }, { sort: { dueDate: -1 } }) as Promise<InvoiceRow[]>,
    repo.vendors.find(ctx.orgId) as Promise<VendorRow[]>,
  ]);
  return rows.filter((row) => status !== 'overdue' || isOverdue(row))
    .map((row) => invoiceDto(row, vendors.find((vendor) => vendor._id.equals(row.vendorId))));
}

export async function getInvoice(ctx: Ctx, id: string) {
  assertCan(ctx, 'finance:view');
  const invoice = await findInvoice(ctx, id);
  return invoiceDto(invoice, await repo.vendors.findById(ctx.orgId, invoice.vendorId) as VendorRow | null);
}

async function checkReferences(ctx: Ctx, input: z.infer<typeof invoiceInput>) {
  if (!await repo.vendors.findById(ctx.orgId, input.vendorId)) throw notFound('Vendor');
  if (input.attachmentId && !await repo.attachments.count(ctx.orgId, { _id: input.attachmentId })) throw notFound('Document');
}

export async function createInvoice(ctx: Ctx, input: z.infer<typeof invoiceInput>) {
  assertCan(ctx, 'invoices:manage');
  await checkReferences(ctx, input);
  try {
    const invoice = await repo.invoices.create(ctx.orgId, { ...input, createdBy: ctx.actor.id, origin: ctx.origin });
    await recordAudit(ctx, {
      action: 'invoice.created', resourceType: 'invoice', resourceId: invoice._id, summary: `Registered invoice ${input.invoiceNumber}`,
      metadata: { amount: input.amount, currency: input.currency },
    });
    return getInvoice(ctx, String(invoice._id));
  } catch (error) {
    throw isDuplicateKey(error) ? duplicate() : error;
  }
}

export async function updateInvoice(ctx: Ctx, id: string, input: z.infer<typeof invoiceInput>) {
  assertCan(ctx, 'invoices:manage');
  const before = await findInvoice(ctx, id);
  await checkReferences(ctx, input);
  try {
    // Once submitted, an invoice is locked: approvers must be looking at what will be paid.
    const updated = await repo.invoices.update(ctx.orgId, { _id: id, status: { $in: ['draft', 'rejected'] } }, { $set: { ...input, status: 'draft' }, $unset: { paymentRequestId: 1 } });
    if (!updated) throw conflict('This invoice is already in the approval process and cannot be edited.');
    await recordAudit(ctx, {
      action: 'invoice.updated', resourceType: 'invoice', resourceId: id, summary: `Updated invoice ${updated.invoiceNumber}`,
      metadata: { from: { amount: before.amount, currency: before.currency }, to: { amount: input.amount, currency: input.currency } },
    });
    return getInvoice(ctx, id);
  } catch (error) {
    throw isDuplicateKey(error) ? duplicate() : error;
  }
}

export async function requestInvoicePayment(ctx: Ctx, id: string, status: 'draft' | 'pending_approval' = 'pending_approval') {
  assertCan(ctx, 'payments:create');
  const invoice = await findInvoice(ctx, id);
  if (invoice.status !== 'draft') throw conflict(invoice.status === 'rejected' ? 'This invoice was rejected. Edit it to submit again.' : 'This invoice already has a payment.');
  const vendor = await repo.vendors.findById(ctx.orgId, invoice.vendorId);
  if (!vendor) throw notFound('Vendor');
  if (!vendor.walletAddress) throw badRequest(`${vendor.name} has no Stellar wallet address yet. Add it to the vendor first.`);
  const description = `Invoice ${invoice.invoiceNumber}${invoice.description ? ` - ${invoice.description}` : ''}`;
  const request = await createPaymentRequest(ctx, {
    type: 'invoice', status, title: `Invoice ${invoice.invoiceNumber} - ${vendor.name}`, purpose: description, category: invoice.category,
    currency: invoice.currency, invoiceId: invoice._id, activeKey: `invoice:${invoice._id}`,
    lines: [{ payeeType: 'vendor', payeeId: vendor._id, payeeName: vendor.name, address: vendor.walletAddress, amount: invoice.amount, description }],
  });
  await repo.invoices.update(ctx.orgId, { _id: id, status: 'draft' }, { status: 'pending_approval', paymentRequestId: request._id });
  return request;
}
