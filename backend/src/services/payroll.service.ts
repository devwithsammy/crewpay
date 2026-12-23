import { z } from 'zod';
import { FREQUENCIES, PAYROLL_CATEGORY } from '@crewpay/shared/constants';
import { formatMoney, fromStroops, sumAmounts, toStroops } from '@crewpay/shared/money';
import { currentPeriod, isValidPeriod, periodLabel } from '@crewpay/shared/period';
import type { PayrollItemRow, PayrollRow } from '../db/models';
import { badRequest, conflict, isDuplicateKey, notFound } from '../http/errors';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Ctx } from './context';
import { createPaymentRequest } from './payments.service';
import { preflight } from './preflight.service';
import { currency, nonNegativeAmount, objectId, optionalText } from './validation';

const adjustment = z.object({
  employeeId: objectId,
  base: nonNegativeAmount.optional(),
  bonus: nonNegativeAmount.optional(),
  deduction: nonNegativeAmount.optional(),
  note: optionalText(200),
});
export const payrollInput = z.object({
  title: optionalText(120),
  kind: z.enum(['regular', 'bonus']).default('regular'),
  frequency: z.enum(FREQUENCIES).default('monthly'),
  period: optionalText(10),
  currency: currency.default('USDC'),
  /** Leave out to include every active person on this schedule and currency. */
  employeeIds: z.array(objectId).max(500).optional(),
  adjustments: z.array(adjustment).max(500).default([]),
});
export const payrollItemInput = adjustment.omit({ employeeId: true });

/** Bonus runs start from zero; regular runs start from the configured pay. */
function computeItem(kind: 'regular' | 'bonus', configured: string, change: z.infer<typeof payrollItemInput> = { note: undefined }) {
  const base = change.base ?? (kind === 'bonus' ? '0.00' : configured);
  const bonus = change.bonus ?? '0.00';
  const deduction = change.deduction ?? '0.00';
  const net = toStroops(base) + toStroops(bonus) - toStroops(deduction);
  if (net <= 0n) throw badRequest('Net pay must be more than zero for everyone in the run.');
  return { base, bonus, deduction, net: fromStroops(net), note: change.note };
}

export async function createPayroll(ctx: Ctx, input: z.infer<typeof payrollInput>) {
  assertCan(ctx, 'payments:create');
  const { kind, frequency } = input;
  const period = input.period ?? currentPeriod(frequency);
  if (!isValidPeriod(frequency, period)) throw badRequest('Choose a valid pay period.');
  const selected = input.employeeIds ? new Set(input.employeeIds) : null;
  const everyone = await repo.employees.find(ctx.orgId, selected ? { _id: { $in: [...selected] } } : { status: 'active' }, { sort: { fullName: 1 } });
  if (selected && everyone.length !== selected.size) throw notFound('One of the selected people');

  const keyFor = (employeeId: unknown) => `${employeeId}:${frequency}:${period}`;
  const alreadyPaid = kind === 'regular' && frequency !== 'one_time'
    ? new Set((await repo.payrollItems.find(ctx.orgId, { activeKey: { $in: everyone.map((person) => keyFor(person._id)) } })).map((item) => String(item.employeeId)))
    : new Set<string>();
  const excluded: { employeeId: string; name: string; reason: string }[] = [];
  const included = everyone.filter((person) => {
    const reason = person.status !== 'active' ? 'Inactive'
      : person.currency !== input.currency ? `Paid in ${person.currency}`
        : !selected && kind === 'regular' && person.frequency !== frequency ? `Paid ${person.frequency.replace('_', '-')}`
          : alreadyPaid.has(String(person._id)) ? `Already in a payroll for ${periodLabel(frequency, period)}`
            : !person.walletAddress ? 'No wallet address' : null;
    if (reason) excluded.push({ employeeId: String(person._id), name: person.fullName, reason });
    return !reason;
  });
  if (!included.length) throw badRequest('Nobody can be included in this payroll.', { code: 'nobody_eligible', excluded });

  const items = included.map((person) => ({
    employeeId: person._id, fullName: person.fullName, jobTitle: person.jobTitle, walletAddress: person.walletAddress,
    ...computeItem(kind, person.amount, input.adjustments.find((row) => row.employeeId === String(person._id))),
    ...(kind === 'regular' && frequency !== 'one_time' && { activeKey: keyFor(person._id) }),
  }));
  const title = input.title ?? `${periodLabel(frequency, period)} ${kind === 'bonus' ? 'bonuses' : 'payroll'}`;
  const payroll = await repo.payrolls.create(ctx.orgId, { title, kind, frequency, period, currency: input.currency, createdBy: ctx.actor.id, origin: ctx.origin });
  try {
    await repo.payrollItems.insertMany(ctx.orgId, items.map((item) => ({ ...item, payrollId: payroll._id })));
  } catch (error) {
    await repo.payrollItems.remove(ctx.orgId, { payrollId: payroll._id });
    await repo.payrolls.remove(ctx.orgId, { _id: payroll._id });
    throw isDuplicateKey(error) ? conflict('Someone in this run was just added to another payroll for the same period.', 'duplicate_payroll') : error;
  }
  const total = sumAmounts(items.map((item) => item.net));
  await recordAudit(ctx, {
    action: 'payroll.created', resourceType: 'payroll', resourceId: payroll._id,
    summary: `Created ${title} for ${items.length} ${items.length === 1 ? 'person' : 'people'} (${formatMoney(total, input.currency)})`, metadata: { period, total, excluded },
  });
  return { ...await getPayroll(ctx, String(payroll._id)), excluded };
}

const findPayroll = async (ctx: Ctx, id: string) => {
  const payroll = await repo.payrolls.findById(ctx.orgId, id) as PayrollRow | null;
  if (!payroll) throw notFound('Payroll');
  return payroll;
};
const loadItems = (ctx: Ctx, payrollId: unknown) =>
  repo.payrollItems.find(ctx.orgId, { payrollId: payrollId as string }, { sort: { fullName: 1 } }) as Promise<PayrollItemRow[]>;

const payrollDto = (row: PayrollRow, items: Pick<PayrollItemRow, 'net'>[]) => ({
  id: String(row._id), title: row.title, kind: row.kind, frequency: row.frequency, period: row.period, periodLabel: periodLabel(row.frequency, row.period),
  currency: row.currency, status: row.status, employees: items.length, total: sumAmounts(items.map((item) => item.net)),
  paymentRequestId: row.paymentRequestId ? String(row.paymentRequestId) : null, executedAt: row.executedAt ?? null, createdAt: row.createdAt, origin: row.origin,
});

export async function listPayrolls(ctx: Ctx) {
  assertCan(ctx, 'finance:view');
  const rows = await repo.payrolls.find(ctx.orgId, {}, { limit: 100 }) as PayrollRow[];
  const items = await repo.payrollItems.find(ctx.orgId, { payrollId: { $in: rows.map((row) => row._id) } }, { limit: 50_000, select: 'payrollId net' });
  return rows.map((row) => payrollDto(row, items.filter((item) => item.payrollId.equals(row._id))));
}

export async function getPayroll(ctx: Ctx, id: string) {
  assertCan(ctx, 'finance:view');
  const payroll = await findPayroll(ctx, id);
  const items = await loadItems(ctx, id);
  return {
    ...payrollDto(payroll, items),
    items: items.map((item) => ({
      id: String(item._id), employeeId: String(item.employeeId), fullName: item.fullName, jobTitle: item.jobTitle, walletAddress: item.walletAddress,
      base: item.base, bonus: item.bonus, deduction: item.deduction, net: item.net, note: item.note ?? null,
    })),
  };
}

const assertDraft = (payroll: PayrollRow) => {
  if (payroll.status !== 'draft') throw conflict('This payroll has been submitted and can no longer be changed.');
};

export async function updatePayrollItem(ctx: Ctx, id: string, itemId: string, input: z.infer<typeof payrollItemInput>) {
  assertCan(ctx, 'payments:create');
  const payroll = await findPayroll(ctx, id);
  assertDraft(payroll);
  const item = await repo.payrollItems.findOne(ctx.orgId, { _id: itemId, payrollId: id });
  if (!item) throw notFound('Payroll entry');
  const next = computeItem(payroll.kind, item.base, { base: item.base, bonus: item.bonus, deduction: item.deduction, ...input });
  await repo.payrollItems.update(ctx.orgId, { _id: itemId, payrollId: id }, next);
  await recordAudit(ctx, {
    action: 'payroll.item_changed', resourceType: 'payroll', resourceId: id, summary: `Changed ${item.fullName}'s pay to ${formatMoney(next.net, payroll.currency)}`,
    metadata: { from: { base: item.base, bonus: item.bonus, deduction: item.deduction, net: item.net }, to: next },
  });
  return getPayroll(ctx, id);
}

export async function removePayrollItem(ctx: Ctx, id: string, itemId: string) {
  assertCan(ctx, 'payments:create');
  assertDraft(await findPayroll(ctx, id));
  if (await repo.payrollItems.count(ctx.orgId, { payrollId: id }) <= 1) throw badRequest('A payroll needs at least one person. Discard it instead.');
  if (!await repo.payrollItems.remove(ctx.orgId, { _id: itemId, payrollId: id })) throw notFound('Payroll entry');
  return getPayroll(ctx, id);
}

export async function discardPayroll(ctx: Ctx, id: string) {
  assertCan(ctx, 'payments:create');
  const payroll = await findPayroll(ctx, id);
  assertDraft(payroll);
  if (!await repo.payrolls.remove(ctx.orgId, { _id: id, status: 'draft' })) throw conflict('This payroll has already been submitted.');
  await repo.payrollItems.remove(ctx.orgId, { payrollId: id });
  await recordAudit(ctx, { action: 'payroll.discarded', resourceType: 'payroll', resourceId: id, summary: `Discarded ${payroll.title}` });
}

export async function preflightPayroll(ctx: Ctx, id: string) {
  assertCan(ctx, 'finance:view');
  const payroll = await findPayroll(ctx, id);
  const items = await loadItems(ctx, id);
  return preflight(ctx, payroll.currency, items.map((item) => ({ id: String(item._id), name: item.fullName, address: item.walletAddress, amount: item.net })));
}

export async function submitPayroll(ctx: Ctx, id: string) {
  assertCan(ctx, 'payments:create');
  // Claiming the status first freezes the entries, so nobody can edit them while they are copied.
  const payroll = await repo.payrolls.update(ctx.orgId, { _id: id, status: 'draft' }, { status: 'pending_approval' }) as PayrollRow | null;
  if (!payroll) {
    await findPayroll(ctx, id);
    throw conflict('This payroll has already been submitted.');
  }
  try {
    const items = await loadItems(ctx, id);
    const request = await createPaymentRequest(ctx, {
      type: 'payroll', status: 'pending_approval', title: payroll.title, purpose: payroll.title, category: payroll.kind === 'bonus' ? 'Bonuses' : PAYROLL_CATEGORY,
      currency: payroll.currency, payrollId: payroll._id, activeKey: `payroll:${payroll._id}`,
      lines: items.map((item) => ({
        payeeType: 'employee', payeeId: item.employeeId, payeeName: item.fullName, address: item.walletAddress, amount: item.net, description: payroll.title,
      })),
    });
    await repo.payrolls.update(ctx.orgId, { _id: id }, { paymentRequestId: request._id });
    return request;
  } catch (error) {
    await repo.payrolls.update(ctx.orgId, { _id: id, paymentRequestId: { $exists: false } }, { status: 'draft' });
    throw error;
  }
}
