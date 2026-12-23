import { z } from 'zod';
import { CATEGORIES, PAYMENT_TYPES, type Currency } from '@crewpay/shared/constants';
import { fromStroops, sumAmounts, toStroops } from '@crewpay/shared/money';
import type { EmployeeRow, ExpenseRow, InvoiceRow, PaymentRequestRow, TransactionRow } from '../db/models';
import { badRequest, notFound } from '../http/errors';
import { explorerTxUrl } from '../integrations/stellar/network';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Ctx } from './context';
import { findOwnEmployee } from './employees.service';
import { isOverdue } from './invoices.service';
import { getTreasury } from './wallets.service';
import { amount, currency, objectId, optionalText, text } from './validation';

const day = z.iso.date();
export const expenseQuery = z.object({
  from: day.optional(),
  to: day.optional(),
  employeeId: objectId.optional(),
  vendorId: objectId.optional(),
  type: z.enum([...PAYMENT_TYPES, 'other']).optional(),
  category: z.enum(CATEGORIES).optional(),
  currency: currency.default('USDC'),
  source: z.enum(['onchain', 'manual', 'sample']).optional(),
});
export type ExpenseQuery = z.infer<typeof expenseQuery>;

export const expenseInput = z.object({
  description: text(200), payeeName: optionalText(120), category: z.enum(CATEGORIES), amount, currency,
  date: day.transform((value) => new Date(`${value}T12:00:00.000Z`)),
});

const startOf = (value: string) => new Date(`${value}T00:00:00.000Z`);
const endOf = (value: string) => new Date(`${value}T23:59:59.999Z`);

const queryExpenses = (ctx: Ctx, { from, to, ...rest }: ExpenseQuery) => {
  const filter = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
  return repo.expenses.find(ctx.orgId, {
    ...filter, ...((from || to) && { date: { ...(from && { $gte: startOf(from) }), ...(to && { $lte: endOf(to) }) } }),
  }, { sort: { date: -1 }, limit: 20_000 }) as Promise<ExpenseRow[]>;
};

const expenseDto = (row: ExpenseRow) => ({
  id: String(row._id), source: row.source, type: row.type, category: row.category, description: row.description, payeeName: row.payeeName ?? null,
  amount: row.amount, currency: row.currency, date: row.date, paymentRequestId: row.paymentRequestId ? String(row.paymentRequestId) : null,
});

const total = (rows: ExpenseRow[]) => sumAmounts(rows.map((row) => row.amount));
const bucket = (row: ExpenseRow) => (row.type === 'payroll' ? 'payroll' : row.type === 'invoice' ? 'vendors' : 'other');
const monthOf = (date: Date) => date.toISOString().slice(0, 7);

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  const cursor = new Date(`${from}-01T00:00:00Z`);
  while (monthOf(cursor) <= to && months.length < 36) {
    months.push(monthOf(cursor));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

function summarize(rows: ExpenseRow[], months: string[]) {
  const categories = new Map<string, bigint>();
  for (const row of rows) categories.set(row.category, (categories.get(row.category) ?? 0n) + toStroops(row.amount));
  const sum = (kind: string) => total(rows.filter((row) => bucket(row) === kind));
  return {
    total: total(rows),
    /** Confirmed on Stellar. */
    verified: total(rows.filter((row) => row.source === 'onchain')),
    manual: total(rows.filter((row) => row.source === 'manual')),
    sample: total(rows.filter((row) => row.source === 'sample')),
    payroll: sum('payroll'), vendors: sum('vendors'), other: sum('other'),
    byCategory: [...categories].sort((a, b) => (b[1] > a[1] ? 1 : -1)).map(([category, value]) => ({ category, amount: fromStroops(value) })),
    byMonth: months.map((month) => {
      const inMonth = rows.filter((row) => monthOf(row.date) === month);
      const part = (kind: string) => total(inMonth.filter((row) => bucket(row) === kind));
      return { month, payroll: part('payroll'), vendors: part('vendors'), other: part('other'), total: total(inMonth) };
    }),
  };
}

export async function expenseReport(ctx: Ctx, query: ExpenseQuery) {
  assertCan(ctx, 'finance:view');
  if (query.from && query.to && query.from > query.to) throw badRequest('The start date must be before the end date.');
  const rows = await queryExpenses(ctx, query);
  const now = monthOf(new Date());
  const first = query.from?.slice(0, 7) ?? (rows.length ? monthOf(rows[rows.length - 1].date) : now);
  const last = query.to?.slice(0, 7) ?? now;
  return { filters: query, currency: query.currency, count: rows.length, ...summarize(rows, monthsBetween(first, last)), expenses: rows.map(expenseDto) };
}
export type ExpenseReport = Awaited<ReturnType<typeof expenseReport>>;

export async function createExpense(ctx: Ctx, input: z.infer<typeof expenseInput>) {
  assertCan(ctx, 'expenses:manage');
  const expense = await repo.expenses.create(ctx.orgId, { ...input, source: 'manual', type: 'other', createdBy: ctx.actor.id }) as ExpenseRow;
  await recordAudit(ctx, { action: 'expense.recorded', resourceType: 'expense', resourceId: expense._id, summary: `Recorded expense: ${input.description}`, metadata: { amount: input.amount, currency: input.currency } });
  return expenseDto(expense);
}

/** Only hand-entered records can be deleted. Confirmed payments stay on the books. */
export async function deleteExpense(ctx: Ctx, id: string) {
  assertCan(ctx, 'expenses:manage');
  const expense = await repo.expenses.findById(ctx.orgId, id);
  if (!expense || !await repo.expenses.remove(ctx.orgId, { _id: id, source: 'manual' })) throw notFound('Editable expense');
  await recordAudit(ctx, { action: 'expense.deleted', resourceType: 'expense', resourceId: id, summary: `Deleted expense: ${expense.description}`, metadata: { amount: expense.amount, currency: expense.currency } });
}

const csvCell = (value: unknown) => {
  const raw = String(value ?? '');
  // A leading = + - @ would run as a formula when opened in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function expenseCsv(ctx: Ctx, query: ExpenseQuery): Promise<string> {
  const report = await expenseReport(ctx, query);
  const sources = { onchain: 'Confirmed on Stellar', manual: 'Entered manually', sample: 'Sample data' };
  return [
    ['Date', 'Description', 'Payee', 'Type', 'Category', 'Amount', 'Currency', 'Source'],
    ...report.expenses.map((row) => [row.date.toISOString().slice(0, 10), row.description, row.payeeName, row.type, row.category, row.amount, row.currency, sources[row.source]]),
  ].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

export const transactionQuery = z.object({
  status: z.enum(['awaiting_signature', 'submitting', 'submitted', 'confirmed', 'failed', 'expired']).optional(),
  currency: currency.optional(),
  from: day.optional(),
  to: day.optional(),
  payeeId: objectId.optional(),
  type: z.enum(PAYMENT_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export async function listTransactions(ctx: Ctx, query: z.infer<typeof transactionQuery>) {
  assertCan(ctx, 'finance:view');
  const { status, currency: asset, from, to, payeeId, type, limit } = query;
  const requestFilter = { ...(payeeId && { 'lines.payeeId': payeeId }), ...(type && { type }) };
  const matching = payeeId || type ? await repo.paymentRequests.find(ctx.orgId, requestFilter, { select: '_id' }) : null;
  const rows = await repo.transactions.find(ctx.orgId, {
    ...(status && { status }), ...(asset && { currency: asset }), ...(matching && { paymentRequestId: { $in: matching.map((row) => row._id) } }),
    ...((from || to) && { createdAt: { ...(from && { $gte: startOf(from) }), ...(to && { $lte: endOf(to) }) } }),
  }, { limit, select: '-signedXdr -unsignedXdr' }) as TransactionRow[];
  const requests = await repo.paymentRequests.find(ctx.orgId, { _id: { $in: rows.map((row) => row.paymentRequestId) } }) as PaymentRequestRow[];
  return rows.map((row) => {
    const request = requests.find((candidate) => candidate._id.equals(row.paymentRequestId));
    return {
      id: String(row._id), hash: row.hash, status: row.status, title: request?.title ?? 'Payment', type: request?.type ?? 'individual',
      reference: row.memo, paymentRequestId: String(row.paymentRequestId), total: row.total, currency: row.currency, payments: row.operations.length,
      recipients: row.operations.slice(0, 3).map((operation) => operation.payeeName), sourceAddress: row.sourceAddress, feeCharged: row.feeCharged ?? null,
      ledger: row.ledger ?? null, failureMessage: row.failureMessage ?? null, createdAt: row.createdAt, confirmedAt: row.confirmedAt ?? null,
      explorerUrl: row.status === 'confirmed' || row.ledger ? explorerTxUrl(row.hash) : null,
    };
  });
}

/** What each person has received in a period, from confirmed payments only. */
export async function paymentsByEmployee(ctx: Ctx, from: string, to: string) {
  assertCan(ctx, 'finance:view');
  const [people, rows] = await Promise.all([
    repo.employees.find(ctx.orgId, { status: 'active' }, { sort: { fullName: 1 } }) as Promise<EmployeeRow[]>,
    repo.expenses.find(ctx.orgId, { source: 'onchain', employeeId: { $exists: true }, date: { $gte: startOf(from), $lte: endOf(to) } }, { limit: 20_000 }) as Promise<ExpenseRow[]>,
  ]);
  return people.map((person) => {
    const mine = rows.filter((row) => String(row.employeeId) === String(person._id));
    const totals = Object.fromEntries([...new Set(mine.map((row) => row.currency))].map((code) => [code, total(mine.filter((row) => row.currency === code))]));
    return { employeeId: String(person._id), name: person.fullName, frequency: person.frequency, expected: `${person.amount} ${person.currency}`, received: totals, paid: mine.length > 0 };
  });
}

const MONTHS_ON_DASHBOARD = 6;

export async function dashboard(ctx: Ctx, asset: Currency) {
  assertCan(ctx, 'finance:view');
  const today = new Date();
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (MONTHS_ON_DASHBOARD - 1), 1));
  const [treasury, all, pending, invoices, recent, people] = await Promise.all([
    getTreasury(ctx),
    queryExpenses(ctx, { currency: asset }),
    repo.paymentRequests.find(ctx.orgId, { status: { $in: ['pending_approval', 'approved', 'processing'] } }) as Promise<PaymentRequestRow[]>,
    repo.invoices.find(ctx.orgId, { status: { $nin: ['paid', 'rejected'] } }) as Promise<InvoiceRow[]>,
    listTransactions(ctx, { limit: 5 }),
    repo.employees.count(ctx.orgId, { status: 'active' }),
  ]);
  const window = all.filter((row) => row.date >= start);
  const { byMonth, byCategory } = summarize(window, monthsBetween(monthOf(start), monthOf(today)));
  const allTime = summarize(all, []);
  const open = invoices.filter((invoice) => invoice.currency === asset);
  const waiting = pending.filter((request) => request.currency === asset);
  return {
    currency: asset, treasury, activeEmployees: people,
    totals: { paid: allTime.total, payroll: allTime.payroll, vendors: allTime.vendors, other: allTime.other, verified: allTime.verified, manual: allTime.manual, sample: allTime.sample },
    pending: {
      count: waiting.length, amount: sumAmounts(waiting.map((request) => request.total)),
      items: pending.slice(0, 5).map((request) => ({ id: String(request._id), title: request.title, status: request.status, total: request.total, currency: request.currency })),
    },
    invoices: { count: open.length, amount: sumAmounts(open.map((invoice) => invoice.amount)), overdue: open.filter((invoice) => isOverdue(invoice)).length },
    byMonth, byCategory, recent,
  };
}

/** A member's own view: their payments and nothing else. */
export async function myPayments(ctx: Ctx) {
  assertCan(ctx, 'self:view');
  const employee = await findOwnEmployee(ctx);
  if (!employee) return [];
  const rows = await repo.expenses.find(ctx.orgId, { source: 'onchain', employeeId: employee._id }, { sort: { date: -1 } }) as ExpenseRow[];
  const receipts = await repo.receipts.find(ctx.orgId, { payeeId: employee._id }, { select: 'lineId number' });
  return rows.map((row) => {
    const receipt = receipts.find((candidate) => String(candidate.lineId) === String(row.lineId));
    return { id: String(row._id), description: row.description, amount: row.amount, currency: row.currency, date: row.date, receiptId: receipt ? String(receipt._id) : null };
  });
}
