import { z } from 'zod';
import {
  APPROVAL_MODES, CURRENCIES, EMPLOYMENT_TYPES, FREQUENCIES, INVOICE_STATUSES, PAYMENT_STATUSES, PAYMENT_TYPES, ROLES,
} from '@crewpay/shared/constants';
import type { createConversation, getConversation, listConversations } from '../agent/agent.service';
import { invoiceExtraction } from '../integrations/ai/extraction';
import type { saveAttachment } from '../services/attachments.service';
import type { employeeDto, getOwnProfile } from '../services/employees.service';
import type { prepareExecution, submitSigned } from '../services/execution.service';
import type { getInvoice } from '../services/invoices.service';
import type { acceptInvitation, invite, listMembers, previewInvitation } from '../services/members.service';
import type { listOrganizations } from '../services/organizations.service';
import type { listRequests, PaymentRequestDto } from '../services/payments.service';
import type { createPayroll, getPayroll, listPayrolls } from '../services/payroll.service';
import type { preflight } from '../services/preflight.service';
import type { getReceipt, ReceiptDto, shareReceipt } from '../services/receipts.service';
import { expenseQuery, type createExpense, type dashboard, type ExpenseReport as Report, type listTransactions, type myPayments } from '../services/reports.service';
import type { vendorDto } from '../services/vendors.service';
import type { connectTreasury, createChallenge, getTreasury } from '../services/wallets.service';

/** What a value looks like after JSON: dates arrive as strings, undefined fields are left out. */
type Wire<T> = T extends Date ? string : T extends (infer U)[] ? Wire<U>[] : T extends object ? Flat<
  { [K in keyof T as undefined extends T[K] ? never : K]: Wire<T[K]> } & { [K in keyof T as undefined extends T[K] ? K : never]?: Wire<T[K]> }
> : T;
type Flat<T> = { [K in keyof T]: T[K] };
type Result<F> = F extends (...args: never[]) => infer R ? Wire<Awaited<R>> : never;
type Item<T> = T extends (infer U)[] ? U : never;

/**
 * Ties a documented response to what the code really returns. Rename, add or remove a field in a service
 * and this file stops compiling until the documentation says the same.
 */
const returns = <T>() => <S extends z.ZodType>(schema: S & ([T] extends [z.output<S>] ? ([z.output<S>] extends [T] ? unknown : { fieldsNotReturned: never }) : { doesNotMatchService: never })): S => schema;

const id = z.string().describe('24-character id').meta({ example: '665f1c2e9b1d8a0012a4c3f7' });
const amount = z.string().describe('Decimal string with up to 7 places. Never a number, so no precision is lost.').meta({ example: '125.50' });
const time = z.string().describe('ISO 8601 date and time').meta({ format: 'date-time', example: '2026-12-23T09:30:00.000Z' });
const address = z.string().describe('Stellar public address').meta({ example: 'GA4P4O34J4DHDQIBC7EKPY5MRN7NAZ2ZL3L7GZKISQAJXQSN2B6FTKXE' });
const hash = z.string().describe('Stellar transaction hash, 64 hex characters');
const currency = z.enum(CURRENCIES);
const role = z.enum(ROLES);
const origin = z.enum(['web', 'agent']).describe('Whether a person or the AI agent created it');
const activity = z.enum(['active', 'inactive']);
const provider = z.enum(['freighter', 'albedo', 'manual']);
const frequency = z.enum(FREQUENCIES);
const paymentStatus = z.enum(PAYMENT_STATUSES);
const paymentType = z.enum(PAYMENT_TYPES);
const txStatus = z.enum(['awaiting_signature', 'submitting', 'submitted', 'confirmed', 'failed', 'expired']);

export const User = z.object({ id, name: z.string(), email: z.string() });
export const Session = z.object({ user: User });
export const Organization = returns<Item<Result<typeof listOrganizations>>>()(z.object({
  id, name: z.string(), isDemo: z.boolean(),
  approvalPolicy: z.object({ mode: z.enum(APPROVAL_MODES), allowOwnerSelfApproval: z.boolean() }),
  role: role.describe('Your role in this organization'),
}));
export const Me = z.object({
  user: User, organizations: z.array(Organization),
  agent: z.object({ demo: z.boolean().describe('True when a script answers instead of an AI model') }),
  network: z.object({ id: z.enum(['testnet', 'public', 'local']), label: z.string() }),
});
export const Health = z.object({ status: z.enum(['ok', 'degraded']), network: z.enum(['testnet', 'public', 'local']), ai: z.enum(['demo', 'openrouter']) });

export const Members = returns<Result<typeof listMembers>>()(z.object({
  members: z.array(z.object({ userId: id, name: z.string(), email: z.string(), role, joinedAt: time })),
  invitations: z.array(z.object({ id, email: z.string().nullish(), role, expiresAt: time })).describe('Pending invitations. Empty unless you can manage members.'),
}));
export const Invitation = returns<Result<typeof invite> & { url: string }>()(z.object({
  id, path: z.string().describe('Contains the secret token. It is shown only once.'), email: z.string().optional(), role, expiresAt: time, url: z.string(),
}));
export const InvitationPreview = returns<Result<typeof previewInvitation>>()(z.object({ organizationName: z.string(), role, email: z.string().nullish() }));
export const Joined = returns<Result<typeof acceptInvitation>>()(z.object({ organizationId: id }));
export const AuditPage = z.object({
  entries: z.array(z.object({
    _id: id, action: z.string().meta({ example: 'payment.approved' }), resourceType: z.string(), resourceId: z.string().optional(), summary: z.string(),
    metadata: z.record(z.string(), z.unknown()), actorId: id, actorName: z.string(), origin, createdAt: time,
  })),
  total: z.number(), page: z.number(), pages: z.number(),
});

export const Employee = returns<Result<typeof employeeDto>>()(z.object({
  id, fullName: z.string(), email: z.string(), jobTitle: z.string(), employmentType: z.enum(EMPLOYMENT_TYPES), department: z.string().nullable(),
  walletAddress: address.nullable(), walletConfirmed: z.boolean().describe('The person set or proved this wallet themselves'), amount, currency, frequency, status: activity,
  paymentDescription: z.string().nullable(), notes: z.string().nullable(), hasAccount: z.boolean(), createdAt: time,
}));
export const OwnProfile = returns<NonNullable<Result<typeof getOwnProfile>>>()(Employee.omit({ notes: true }));
export const OwnPayment = returns<Item<Result<typeof myPayments>>>()(z.object({ id, description: z.string(), amount, currency, date: time, receiptId: id.nullable() }));

const walletFields = { id, address, label: z.string(), provider, isPrimary: z.boolean(), createdAt: time };
const balances = z.object({ USDC: amount, XLM: amount });
export const Wallet = returns<Result<typeof connectTreasury>>()(z.object(walletFields));
export const Challenge = returns<Result<typeof createChallenge>>()(z.object({
  xdr: z.string().describe('Unsigned transaction to sign in the wallet. It cannot move money.'), networkPassphrase: z.string(),
}));
export const Treasury = returns<Result<typeof getTreasury>>()(z.object({
  network: z.object({ id: z.enum(['testnet', 'public', 'local']), label: z.string(), passphrase: z.string(), usdcIssuer: z.string().nullable() }),
  wallets: z.array(z.union([
    z.object({ ...walletFields, state: z.enum(['live', 'unfunded']), balances, spendable: balances, hasUsdcTrustline: z.boolean() }),
    z.object({ ...walletFields, state: z.literal('unavailable'), balances: z.null(), spendable: z.null(), hasUsdcTrustline: z.null() }),
  ])),
  totals: balances.nullable().describe('Null when any balance could not be read from the ledger'),
}));

export const Vendor = returns<Result<typeof vendorDto>>()(z.object({
  id, name: z.string(), email: z.string().nullable(), category: z.string(), walletAddress: address.nullable(), notes: z.string().nullable(), status: activity,
}));
export const Attachment = returns<Result<typeof saveAttachment>>()(z.object({
  id, filename: z.string(), mimeType: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']), size: z.number().describe('Bytes'),
}));
export const InvoiceExtraction = invoiceExtraction;
export const Invoice = returns<Result<typeof getInvoice>>()(z.object({
  id, invoiceNumber: z.string(), vendorId: id, vendorName: z.string(), vendorWallet: address.nullable(), amount, currency, issueDate: time.nullable(), dueDate: time,
  description: z.string().nullable(), category: z.string(), status: z.enum(INVOICE_STATUSES), overdue: z.boolean(), attachmentId: id.nullable(),
  paymentRequestId: id.nullable(), paidAt: time.nullable(), createdAt: time, origin,
}));

export const PayrollSummary = returns<Item<Result<typeof listPayrolls>>>()(z.object({
  id, title: z.string(), kind: z.enum(['regular', 'bonus']), frequency, period: z.string().meta({ example: '2026-12' }), periodLabel: z.string().meta({ example: 'December 2026' }),
  currency, status: paymentStatus, employees: z.number(), total: amount, paymentRequestId: id.nullable(), executedAt: time.nullable(), createdAt: time, origin,
}));
export const Payroll = returns<Result<typeof getPayroll>>()(PayrollSummary.extend({
  items: z.array(z.object({
    id, employeeId: id, fullName: z.string(), jobTitle: z.string(), walletAddress: address, base: amount, bonus: amount, deduction: amount, net: amount, note: z.string().nullable(),
  })),
}));
export const CreatedPayroll = returns<Result<typeof createPayroll>>()(Payroll.extend({
  excluded: z.array(z.object({ employeeId: id, name: z.string(), reason: z.string() })).describe('People left out of this run, and why'),
}));

export const Created = z.object({ id });
export const PaymentRequestSummary = returns<Item<Result<typeof listRequests>>>()(z.object({
  id, reference: z.string(), type: paymentType, title: z.string(), status: paymentStatus, currency, total: amount, recipients: z.number(), paid: z.number(),
  origin, createdAt: time, completedAt: time.nullable(),
}));
export const PaymentRequest = returns<Wire<PaymentRequestDto>>()(z.object({
  id, reference: z.string(), type: paymentType, title: z.string(), purpose: z.string(), category: z.string(), status: paymentStatus, currency,
  assetIssuer: z.string().nullable(), network: z.string(), total: amount, origin, createdAt: time, approvedAt: time.nullable(), completedAt: time.nullable(),
  rejectionReason: z.string().nullable(), payrollId: id.nullable(), invoiceId: id.nullable(), initiatedBy: z.string(), policyMode: z.enum(APPROVAL_MODES),
  outstandingApprovals: z.array(z.string()), canApprove: z.boolean(), approvalBlockedReason: z.string().nullable(),
  decisions: z.array(z.object({ name: z.string(), role, decision: z.enum(['approved', 'rejected']), note: z.string().nullable(), at: time })),
  lines: z.array(z.object({
    id, payeeType: z.enum(['employee', 'vendor']), payeeId: id, payeeName: z.string(), address, amount, description: z.string(),
    status: z.enum(['unpaid', 'processing', 'paid', 'failed']), failureReason: z.string().nullable(), receiptId: id.nullable(), receiptNumber: z.string().nullable(),
  })),
  transactions: z.array(z.object({
    id, hash, status: txStatus, failureMessage: z.string().nullable(), ledger: z.number().nullable(), feeCharged: z.string().nullable(), maxFee: z.string(), total: amount,
    validUntil: time, confirmedAt: time.nullable(), explorerUrl: z.string().nullable(),
  })),
}));
export const Preflight = returns<Result<typeof preflight>>()(z.object({
  network: z.string(), currency,
  recipients: z.array(z.object({ id, name: z.string(), address, amount, ok: z.boolean(), problem: z.string().nullable() })),
  funds: z.object({
    sourceAddress: address.nullable(), available: amount.nullable(), required: amount, maxFee: z.string().describe('Upper bound in XLM'), transactions: z.number(), problems: z.array(z.string()),
  }),
  ready: z.boolean().describe('True when everyone can be paid and the treasury has enough'),
}));
export const PreparedPayment = returns<Result<typeof prepareExecution>>()(z.object({
  transactions: z.array(z.object({
    id, xdr: z.string().describe('Unsigned transaction. Sign it in the treasury wallet.'), hash, sourceAddress: address, total: amount, currency, payments: z.number(),
    maxFee: z.string(), memo: z.string(), validUntil: time, status: txStatus,
  })),
  networkPassphrase: z.string(),
}));
export const SubmitResult = returns<Result<typeof submitSigned>>()(z.object({
  id, hash, status: txStatus, ledger: z.number().nullable(), feeCharged: z.string().nullable(), failureCode: z.string().nullable(), failureMessage: z.string().nullable(),
  paymentRequestId: id, paymentStatus,
}));
export const Transaction = returns<Item<Result<typeof listTransactions>>>()(z.object({
  id, hash, status: txStatus, title: z.string(), type: paymentType, reference: z.string(), paymentRequestId: id, total: amount, currency, payments: z.number(),
  recipients: z.array(z.string()).describe('The first three names'), sourceAddress: address, feeCharged: z.string().nullable(), ledger: z.number().nullable(),
  failureMessage: z.string().nullable(), createdAt: time, confirmedAt: time.nullable(), explorerUrl: z.string().nullable(),
}));

export const SharedReceipt = returns<Wire<ReceiptDto>>()(z.object({
  id, number: z.string(), kind: z.enum(['remuneration', 'invoice', 'payment']), status: z.literal('confirmed'), organizationName: z.string(), description: z.string(),
  requestReference: z.string(), invoiceNumber: z.string().nullable(), senderAddress: address, recipientName: z.string(), recipientAddress: address, amount, currency,
  assetIssuer: z.string().nullable(), network: z.string(), networkFee: z.string(), paymentsInTransaction: z.number(), hash, ledger: z.number(), confirmedAt: time,
  explorerUrl: z.string(), paymentRequestId: id,
}));
export const Receipt = returns<Result<typeof getReceipt>>()(SharedReceipt.extend({ sharePath: z.string().nullable().describe('Page on the frontend, or null when not shared') }));
export const ShareLink = returns<Result<typeof shareReceipt>>()(z.object({ sharePath: z.string().nullable() }));

const byCategory = z.array(z.object({ category: z.string(), amount }));
const byMonth = z.array(z.object({ month: z.string().meta({ example: '2026-12' }), payroll: amount, vendors: amount, other: amount, total: amount }));
const source = z.enum(['onchain', 'manual', 'sample']).describe('onchain means confirmed on Stellar');
export const Expense = returns<Result<typeof createExpense>>()(z.object({
  id, source, type: z.enum([...PAYMENT_TYPES, 'other']), category: z.string(), description: z.string(), payeeName: z.string().nullable(), amount, currency, date: time, paymentRequestId: id.nullable(),
}));
const report = returns<Omit<Wire<Report>, 'filters'>>()(z.object({
  currency, count: z.number(), total: amount, verified: amount, manual: amount, sample: amount, payroll: amount, vendors: amount, other: amount, byCategory, byMonth, expenses: z.array(Expense),
}));
export const ExpenseReport = report.extend({ filters: expenseQuery });
export const EmployeeDetail = Employee.extend({ payments: z.array(Expense), totalPaid: amount.describe('Confirmed on Stellar, in this person\'s currency') });
export const Dashboard = returns<Result<typeof dashboard>>()(z.object({
  currency, treasury: Treasury, activeEmployees: z.number(),
  totals: z.object({ paid: amount, payroll: amount, vendors: amount, other: amount, verified: amount, manual: amount, sample: amount }),
  pending: z.object({ count: z.number(), amount, items: z.array(z.object({ id, title: z.string(), status: paymentStatus, total: amount, currency })) }),
  invoices: z.object({ count: z.number(), amount, overdue: z.number() }),
  byMonth, byCategory, recent: z.array(Transaction),
}));

export const ConversationSummary = returns<Item<Result<typeof listConversations>>>()(z.object({ id, title: z.string(), updatedAt: time }));
export const NewConversation = returns<Result<typeof createConversation>>()(z.object({ id, title: z.string() }));
const card = z.object({ type: z.enum(['payment', 'payroll', 'receipt', 'invoice']), id });
export const Conversation = returns<Result<typeof getConversation>>()(z.object({
  id, title: z.string(),
  messages: z.array(z.object({
    id, role: z.enum(['user', 'assistant']), text: z.string(), attachmentName: z.string().nullable(), cards: z.array(card).describe('Records to show under the message'), tools: z.array(z.string()),
  })),
}));

export const ErrorResponse = z.object({
  error: z.object({
    code: z.string().describe('Stable, for programs').meta({ example: 'validation_failed' }),
    message: z.string().describe('Plain language, ready to show to a person'),
    fields: z.record(z.string(), z.string()).optional().describe('Problems by field, when a form is invalid'),
    details: z.unknown().optional(),
  }),
});
