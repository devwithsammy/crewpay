import type { Model, ProjectionType, QueryFilter, SortOrder, Types, UpdateQuery } from 'mongoose';
import { isValidObjectId } from 'mongoose';
import * as m from '../db/models';

export type Id = Types.ObjectId | string;
type Row<T> = T & { _id: Types.ObjectId };
interface FindOptions<T> { sort?: Record<string, SortOrder>; limit?: number; skip?: number; select?: ProjectionType<T> }

/**
 * Tenant isolation lives here: every method takes the organization first and adds it to the
 * filter last, so a service cannot read or write another organization's rows by accident.
 */
function scoped<T>(model: Model<T>) {
  const within = (organizationId: Id, filter: QueryFilter<T> = {}) => ({ ...filter, organizationId }) as QueryFilter<T>;
  return {
    find: (org: Id, filter?: QueryFilter<T>, options: FindOptions<T> = {}) =>
      model.find(within(org, filter), options.select ?? null)
        .sort(options.sort ?? { createdAt: -1 }).skip(options.skip ?? 0).limit(options.limit ?? 1000)
        .lean().exec() as unknown as Promise<Row<T>[]>,
    findOne: (org: Id, filter: QueryFilter<T>) =>
      model.findOne(within(org, filter)).lean().exec() as unknown as Promise<Row<T> | null>,
    findById: async (org: Id, id: Id) =>
      (isValidObjectId(id)
        ? model.findOne(within(org, { _id: id } as QueryFilter<T>)).lean().exec()
        : null) as unknown as Promise<Row<T> | null>,
    count: (org: Id, filter?: QueryFilter<T>) => model.countDocuments(within(org, filter)).exec(),
    create: async (org: Id, data: object) =>
      (await model.create({ ...data, organizationId: org } as never) as unknown as { toObject(): Row<T> }).toObject(),
    insertMany: (org: Id, rows: object[]) => model.insertMany(rows.map((row) => ({ ...row, organizationId: org })) as never),
    /** Atomic compare-and-set: resolves to null when nothing matched the filter. */
    update: (org: Id, filter: QueryFilter<T>, update: UpdateQuery<T>, arrayFilters?: Record<string, unknown>[]) =>
      model.findOneAndUpdate(within(org, filter), update, { returnDocument: 'after', runValidators: true, arrayFilters })
        .lean().exec() as unknown as Promise<Row<T> | null>,
    updateMany: (org: Id, filter: QueryFilter<T>, update: UpdateQuery<T>) => model.updateMany(within(org, filter), update).exec(),
    remove: async (org: Id, filter: QueryFilter<T>) => (await model.deleteMany(within(org, filter)).exec()).deletedCount,
  };
}

export const memberships = scoped(m.Membership);
export const invitations = scoped(m.Invitation);
export const employees = scoped(m.Employee);
export const vendors = scoped(m.Vendor);
export const wallets = scoped(m.Wallet);
export const walletChallenges = scoped(m.WalletChallenge);
export const attachments = scoped(m.Attachment);
export const invoices = scoped(m.Invoice);
export const payrolls = scoped(m.Payroll);
export const payrollItems = scoped(m.PayrollItem);
export const paymentRequests = scoped(m.PaymentRequest);
export const approvals = scoped(m.Approval);
export const transactions = scoped(m.Transaction);
export const receipts = scoped(m.Receipt);
export const expenses = scoped(m.Expense);
export const auditLogs = scoped(m.AuditLog);
export const conversations = scoped(m.AgentConversation);
export const agentMessages = scoped(m.AgentMessage);
