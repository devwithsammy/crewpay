import { z } from 'zod';
import { EMPLOYMENT_TYPES, FREQUENCIES } from '@crewpay/shared/constants';
import type { EmployeeRow } from '../db/models';
import { conflict, isDuplicateKey, notFound } from '../http/errors';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Ctx } from './context';
import { amount, currency, email, optionalAddress, optionalText, stellarAddress, text } from './validation';

export const employeeInput = z.object({
  fullName: text(120),
  email,
  jobTitle: text(120),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  department: optionalText(80),
  walletAddress: optionalAddress,
  amount,
  currency,
  frequency: z.enum(FREQUENCIES),
  paymentDescription: optionalText(200),
  notes: optionalText(1000),
  status: z.enum(['active', 'inactive']).default('active'),
});
export const ownProfileInput = z.object({ fullName: text(120), walletAddress: stellarAddress });

export const employeeDto = (row: EmployeeRow) => ({
  id: String(row._id),
  fullName: row.fullName, email: row.email, jobTitle: row.jobTitle, employmentType: row.employmentType,
  department: row.department ?? null, walletAddress: row.walletAddress ?? null, walletConfirmed: Boolean(row.walletVerifiedAt),
  amount: row.amount, currency: row.currency, frequency: row.frequency, status: row.status,
  paymentDescription: row.paymentDescription ?? null, notes: row.notes ?? null, hasAccount: Boolean(row.userId), createdAt: row.createdAt,
});

export async function listEmployees(ctx: Ctx) {
  assertCan(ctx, 'finance:view');
  return (await repo.employees.find(ctx.orgId, {}, { sort: { status: 1, fullName: 1 } })).map(employeeDto);
}

export async function getEmployee(ctx: Ctx, id: string) {
  assertCan(ctx, 'finance:view');
  const employee = await repo.employees.findById(ctx.orgId, id);
  if (!employee) throw notFound('Employee');
  return employeeDto(employee);
}

const emailTaken = () => conflict('Someone with this email is already on the team.', 'email_taken');

export async function createEmployee(ctx: Ctx, input: z.infer<typeof employeeInput>) {
  assertCan(ctx, 'employees:manage');
  try {
    const employee = await repo.employees.create(ctx.orgId, input);
    await recordAudit(ctx, { action: 'employee.created', resourceType: 'employee', resourceId: employee._id, summary: `Added ${employee.fullName} to the team` });
    return employeeDto(employee);
  } catch (error) {
    throw isDuplicateKey(error) ? emailTaken() : error;
  }
}

export async function updateEmployee(ctx: Ctx, id: string, input: z.infer<typeof employeeInput>) {
  assertCan(ctx, 'employees:manage');
  const before = await repo.employees.findById(ctx.orgId, id);
  if (!before) throw notFound('Employee');
  const walletChanged = input.walletAddress !== before.walletAddress;
  const unset = {
    ...(!input.walletAddress && { walletAddress: 1 }), ...(walletChanged && { walletVerifiedAt: 1 }),
    ...(!input.department && { department: 1 }), ...(!input.notes && { notes: 1 }), ...(!input.paymentDescription && { paymentDescription: 1 }),
  };
  try {
    const employee = await repo.employees.update(ctx.orgId, { _id: id }, { $set: input, ...(Object.keys(unset).length && { $unset: unset }) });
    const keys = ['fullName', 'email', 'jobTitle', 'employmentType', 'department', 'walletAddress', 'amount', 'currency', 'frequency', 'status'] as const;
    const changes = Object.fromEntries(keys.filter((key) => before[key] !== employee![key]).map((key) => [key, { from: before[key], to: employee![key] }]));
    await recordAudit(ctx, {
      action: 'employee.updated', resourceType: 'employee', resourceId: id,
      summary: `Updated ${employee!.fullName}${walletChanged ? ' (wallet address changed)' : ''}`, metadata: { changes },
    });
    return employeeDto(employee!);
  } catch (error) {
    throw isDuplicateKey(error) ? emailTaken() : error;
  }
}

/** The signed-in person's own payroll record, matched by account rather than by anything they send. */
export const findOwnEmployee = (ctx: Ctx) => repo.employees.findOne(ctx.orgId, { userId: ctx.actor.id });

export async function getOwnProfile(ctx: Ctx) {
  assertCan(ctx, 'self:view');
  const employee = await findOwnEmployee(ctx);
  if (!employee) return null;
  const { notes: _internal, ...profile } = employeeDto(employee);
  return profile;
}

export async function updateOwnProfile(ctx: Ctx, input: z.infer<typeof ownProfileInput>) {
  assertCan(ctx, 'self:view');
  const before = await findOwnEmployee(ctx);
  if (!before) throw notFound('Your team profile');
  const walletChanged = before.walletAddress !== input.walletAddress;
  const employee = await repo.employees.update(ctx.orgId, { _id: before._id }, { ...input, ...(walletChanged && { walletVerifiedAt: new Date() }) });
  await recordAudit(ctx, {
    action: 'employee.self_updated', resourceType: 'employee', resourceId: before._id,
    summary: `${employee!.fullName} updated their ${walletChanged ? 'wallet address' : 'profile'}`,
    metadata: walletChanged ? { walletAddress: { from: before.walletAddress, to: input.walletAddress } } : {},
  });
  return getOwnProfile(ctx);
}
