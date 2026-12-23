import { can } from '@crewpay/shared/permissions';
import { Receipt, type PaymentLineRow, type PaymentRequestRow, type ReceiptRow, type TransactionRow } from '../db/models';
import { isDuplicateKey, notFound } from '../http/errors';
import { explorerTxUrl, network } from '../integrations/stellar/network';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Ctx } from './context';
import { randomToken, reference } from './crypto';
import { findOwnEmployee } from './employees.service';

/** One receipt per recipient, created only from a transaction the ledger has confirmed. */
export async function issueReceipts(ctx: Ctx, request: PaymentRequestRow, transaction: TransactionRow, lines: PaymentLineRow[]) {
  if (transaction.status !== 'confirmed') throw new Error('Receipts are only issued for confirmed transactions.');
  const invoice = request.invoiceId ? await repo.invoices.findById(ctx.orgId, request.invoiceId) : null;
  for (const line of lines) {
    try {
      await repo.receipts.create(ctx.orgId, {
        number: reference('CP'),
        kind: request.type === 'payroll' ? 'remuneration' : request.type === 'invoice' ? 'invoice' : 'payment',
        paymentRequestId: request._id, transactionId: transaction._id, lineId: line._id, payeeId: line.payeeId,
        organizationName: ctx.org.name, description: line.description, requestReference: request.reference, invoiceNumber: invoice?.invoiceNumber,
        senderAddress: transaction.sourceAddress, recipientName: line.payeeName, recipientAddress: line.address,
        amount: line.amount, currency: request.currency, assetIssuer: request.assetIssuer, network: network().label,
        networkFee: transaction.feeCharged, paymentsInTransaction: transaction.operations.length,
        hash: transaction.hash, ledger: transaction.ledger, confirmedAt: transaction.confirmedAt,
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }
}

export const receiptDto = (row: ReceiptRow) => ({
  id: String(row._id), number: row.number, kind: row.kind, status: 'confirmed' as const, organizationName: row.organizationName,
  description: row.description, requestReference: row.requestReference, invoiceNumber: row.invoiceNumber ?? null,
  senderAddress: row.senderAddress, recipientName: row.recipientName, recipientAddress: row.recipientAddress,
  amount: row.amount, currency: row.currency, assetIssuer: row.assetIssuer ?? null, network: row.network, networkFee: row.networkFee,
  paymentsInTransaction: row.paymentsInTransaction, hash: row.hash, ledger: row.ledger, confirmedAt: row.confirmedAt,
  explorerUrl: explorerTxUrl(row.hash), paymentRequestId: String(row.paymentRequestId),
});
export type ReceiptDto = ReturnType<typeof receiptDto>;

/** Finance roles see every receipt; everyone else sees only their own. */
async function visibleTo(ctx: Ctx) {
  assertCan(ctx, 'self:view');
  if (can(ctx.role, 'finance:view')) return {};
  const employee = await findOwnEmployee(ctx);
  return employee ? { payeeId: employee._id } : null;
}

export async function listReceipts(ctx: Ctx, limit = 200) {
  const filter = await visibleTo(ctx);
  return filter ? (await repo.receipts.find(ctx.orgId, filter, { limit }) as ReceiptRow[]).map(receiptDto) : [];
}

export async function getReceipt(ctx: Ctx, idOrNumber: string) {
  const filter = await visibleTo(ctx);
  const key = /^CP-/.test(idOrNumber) ? { number: idOrNumber } : /^[a-f0-9]{24}$/i.test(idOrNumber) ? { _id: idOrNumber } : null;
  const receipt = filter && key && await repo.receipts.findOne(ctx.orgId, { ...filter, ...key }) as ReceiptRow | null;
  if (!receipt) throw notFound('Receipt');
  return { ...receiptDto(receipt), sharePath: receipt.shareToken ? `/r/${receipt.shareToken}` : null };
}

export async function shareReceipt(ctx: Ctx, id: string) {
  const receipt = await getReceipt(ctx, id);
  if (receipt.sharePath) return { sharePath: receipt.sharePath };
  const token = randomToken();
  await repo.receipts.update(ctx.orgId, { _id: receipt.id, shareToken: { $exists: false } }, { shareToken: token });
  await recordAudit(ctx, { action: 'receipt.shared', resourceType: 'receipt', resourceId: receipt.id, summary: `Created a share link for receipt ${receipt.number}` });
  return { sharePath: (await getReceipt(ctx, id)).sharePath };
}

export async function unshareReceipt(ctx: Ctx, id: string) {
  const receipt = await getReceipt(ctx, id);
  await repo.receipts.update(ctx.orgId, { _id: receipt.id }, { $unset: { shareToken: 1 } });
  await recordAudit(ctx, { action: 'receipt.unshared', resourceType: 'receipt', resourceId: receipt.id, summary: `Turned off the share link for receipt ${receipt.number}` });
}

export async function getSharedReceipt(token: string) {
  const receipt = await Receipt.findOne({ shareToken: token }).lean() as ReceiptRow | null;
  if (!receipt) throw notFound('Receipt');
  return receiptDto(receipt);
}
