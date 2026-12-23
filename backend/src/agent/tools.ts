import { z } from 'zod';
import { CATEGORIES, FREQUENCIES } from '@crewpay/shared/constants';
import { sumAmounts } from '@crewpay/shared/money';
import { can, type Permission } from '@crewpay/shared/permissions';
import type { ApiTool } from '../integrations/ai/client';
import { AppError } from '../http/errors';
import type { Ctx } from '../services/context';
import * as employees from '../services/employees.service';
import * as invoices from '../services/invoices.service';
import * as payments from '../services/payments.service';
import * as payroll from '../services/payroll.service';
import { preflight } from '../services/preflight.service';
import * as receipts from '../services/receipts.service';
import * as reports from '../services/reports.service';
import * as vendors from '../services/vendors.service';
import * as wallets from '../services/wallets.service';
import { amount, currency, objectId, text } from '../services/validation';

export interface Card { type: 'payment' | 'payroll' | 'receipt' | 'invoice'; id: string }
export interface ToolOutcome { result: unknown; cards?: Card[] }
interface AgentTool {
  description: string;
  permission: Permission;
  input: z.ZodType;
  run(ctx: Ctx, input: never, call: { id: string }): Promise<ToolOutcome>;
}

/** Ties each tool's handler to its schema, so `run` receives validated, typed input. */
const tool = <S extends z.ZodType>(definition: {
  description: string; permission: Permission; input: S; run(ctx: Ctx, input: z.output<S>, call: { id: string }): Promise<ToolOutcome>;
}) => definition as unknown as AgentTool;

const day = z.iso.date();
const none = z.object({});
const byName = (query: string | undefined, name: string) => !query || name.toLowerCase().includes(query.toLowerCase());

/** What the model learns about a request. People see the full preview from the database, not from the model. */
const requestSummary = async (ctx: Ctx, id: string) => {
  const request = await payments.getRequest(ctx, id);
  return {
    id, reference: request.reference, title: request.title, status: request.status, currency: request.currency, total: request.total,
    network: request.network, purpose: request.purpose, requestedBy: request.initiatedBy, stillNeedsApprovalFrom: request.outstandingApprovals,
    lines: request.lines.slice(0, 100).map(({ payeeName, address, amount: paid, status, failureReason }) => ({ payeeName, address, amount: paid, status, failureReason })),
    transactions: request.transactions.map(({ hash, status, ledger, feeCharged, failureMessage, explorerUrl }) => ({ hash, status, ledger, feeCharged, failureMessage, explorerUrl })),
  };
};

/**
 * Everything the agent can do. There is deliberately no tool to approve, sign or send a payment: those
 * need a person, their role and the treasury wallet. The services re-check permissions on every call.
 */
export const TOOLS = {
  get_team_members: tool({
    description: 'List employees and contractors with id, role, pay amount, currency, pay schedule, status and whether they have a wallet. Use it to resolve a name to an id before paying someone.',
    permission: 'finance:view',
    input: z.object({ name: z.string().max(100).optional().describe('Filter by part of a name'), status: z.enum(['active', 'inactive']).optional() }),
    run: async (ctx, { name, status }) => {
      const found = (await employees.listEmployees(ctx)).filter((person) => byName(name, person.fullName) && (!status || person.status === status));
      return { result: { count: found.length, people: found.map(({ id, fullName, jobTitle, employmentType, department, amount: pay, currency: code, frequency, status: state, walletAddress }) => ({ id, fullName, jobTitle, employmentType, department, amount: pay, currency: code, frequency, status: state, hasWallet: Boolean(walletAddress) })) } };
    },
  }),
  get_employee_payment_details: tool({
    description: 'Full pay settings, wallet address, wallet readiness on Stellar, and confirmed payments received this year for one person.',
    permission: 'finance:view',
    input: z.object({ employeeId: objectId }),
    run: async (ctx, { employeeId }) => {
      const person = await employees.getEmployee(ctx, employeeId);
      const [history, wallet] = await Promise.all([
        reports.expenseReport(ctx, { employeeId, currency: person.currency, from: `${new Date().getUTCFullYear()}-01-01` }),
        person.walletAddress ? preflight(ctx, person.currency, [{ id: person.id, name: person.fullName, address: person.walletAddress, amount: person.amount }]) : null,
      ]);
      return { result: { ...person, walletReady: wallet?.recipients[0].ok ?? false, walletProblem: wallet?.recipients[0].problem ?? (person.walletAddress ? null : 'No wallet address'), paidThisYear: history.total, payments: history.expenses.slice(0, 12) } };
    },
  }),
  get_organization_balance: tool({
    description: 'Live treasury balances per wallet, read from the Stellar ledger. USDC and XLM are separate and must never be added together.',
    permission: 'finance:view', input: none,
    run: async (ctx) => ({ result: await wallets.getTreasury(ctx) }),
  }),
  get_vendors: tool({
    description: 'List vendors with id, category and whether they have a wallet address.',
    permission: 'finance:view', input: z.object({ name: z.string().max(100).optional() }),
    run: async (ctx, { name }) => ({ result: (await vendors.listVendors(ctx)).filter((vendor) => byName(name, vendor.name)) }),
  }),
  get_pending_invoices: tool({
    description: 'List invoices. Defaults to all unpaid ones. An invoice in draft has no payment request yet.',
    permission: 'finance:view',
    input: z.object({ status: z.enum(['unpaid', 'overdue', 'draft', 'pending_approval', 'approved', 'paid', 'rejected']).default('unpaid'), vendorId: objectId.optional() }),
    run: async (ctx, input) => {
      const found = await invoices.listInvoices(ctx, input);
      const totals = Object.fromEntries((['USDC', 'XLM'] as const).map((code) => [code, sumAmounts(found.filter((row) => row.currency === code).map((row) => row.amount))]));
      return { result: { count: found.length, totals, invoices: found.slice(0, 100) } };
    },
  }),
  get_expense_summary: tool({
    description: 'Spending totals for a date range in one currency, split by payroll, vendors, category and month. "verified" is confirmed on Stellar, "manual" was typed in, "sample" is demo data and must be described as sample data.',
    permission: 'finance:view',
    input: z.object({ from: day, to: day, currency: currency.default('USDC'), type: z.enum(['payroll', 'invoice', 'individual', 'other']).optional(), employeeId: objectId.optional(), vendorId: objectId.optional() }),
    run: async (ctx, input) => {
      const { expenses, ...summary } = await reports.expenseReport(ctx, input);
      return { result: { ...summary, latest: expenses.slice(0, 15) } };
    },
  }),
  get_recent_transactions: tool({
    description: 'Latest Stellar transactions with status, hash and explorer link. Only status "confirmed" means money moved.',
    permission: 'finance:view', input: z.object({ limit: z.number().int().min(1).max(25).default(5) }),
    run: async (ctx, { limit }) => ({ result: await reports.listTransactions(ctx, { limit }) }),
  }),
  get_payment_status_by_person: tool({
    description: 'For each active person, what they received in a date range from confirmed payments. Use it for questions like "who has not been paid this month".',
    permission: 'finance:view', input: z.object({ from: day, to: day }),
    run: async (ctx, { from, to }) => ({ result: await reports.paymentsByEmployee(ctx, from, to) }),
  }),
  list_payment_requests: tool({
    description: 'List payment requests, optionally by status, with ids and references.',
    permission: 'finance:view', input: payments.paymentQuery,
    run: async (ctx, input) => ({ result: (await payments.listRequests(ctx, input)).slice(0, 50) }),
  }),
  calculate_payment_batch: tool({
    description: 'Dry run. Checks whether a list of people or vendors can be paid now: totals, wallet readiness, treasury funds and the maximum fee. Creates nothing.',
    permission: 'finance:view',
    input: z.object({ currency, payments: z.array(z.object({ payeeType: z.enum(['employee', 'vendor']), payeeId: objectId, amount })).min(1).max(100) }),
    run: async (ctx, { currency: code, payments: rows }) => {
      const [people, suppliers] = await Promise.all([employees.listEmployees(ctx), vendors.listVendors(ctx)]);
      const lines = rows.map((row) => {
        const payee = row.payeeType === 'employee' ? people.find((person) => person.id === row.payeeId) : suppliers.find((vendor) => vendor.id === row.payeeId);
        if (!payee) throw new AppError(404, 'not_found', `No ${row.payeeType} with id ${row.payeeId}.`);
        const name = 'fullName' in payee ? payee.fullName : payee.name;
        if (!payee.walletAddress) throw new AppError(422, 'no_wallet', `${name} has no wallet address.`);
        return { id: row.payeeId, name, address: payee.walletAddress, amount: row.amount };
      });
      return { result: await preflight(ctx, code, lines) };
    },
  }),
  create_payroll_draft: tool({
    description: 'Create a draft payroll in one currency. Omit employeeIds to include every active person on that schedule. Returns who was left out and why. Always follow with submit_payment_for_approval once the user is happy, or straight away if they clearly asked to pay.',
    permission: 'payments:create',
    input: z.object({
      frequency: z.enum(FREQUENCIES).default('monthly'),
      kind: z.enum(['regular', 'bonus']).default('regular').describe('bonus starts everyone at zero, so give each person a bonus adjustment'),
      period: z.string().max(10).optional().describe('YYYY-MM for monthly, YYYY-Www for weekly, YYYY-MM-DD for one_time. Defaults to now.'),
      currency: currency.default('USDC'),
      employeeIds: z.array(objectId).max(500).optional(),
      adjustments: z.array(z.object({ employeeId: objectId, base: amount.optional(), bonus: amount.optional(), deduction: amount.optional(), note: z.string().max(200).optional() })).max(500).default([]),
    }),
    run: async (ctx, input) => {
      const draft = await payroll.createPayroll(ctx, payroll.payrollInput.parse(input));
      return { result: { ...draft, items: draft.items.slice(0, 100) }, cards: [{ type: 'payroll', id: draft.id }] };
    },
  }),
  register_invoice: tool({
    description: 'Save an invoice as a draft, for example from a document the user attached. The vendor must already exist; if not, ask the user to add the vendor so a person verifies the wallet address. Only use amounts and dates from the user or the document.',
    permission: 'invoices:manage',
    input: z.object({
      vendorId: objectId, invoiceNumber: text(60), amount, currency, issueDate: day.optional(), dueDate: day,
      description: z.string().max(500).optional(), category: z.enum(CATEGORIES), attachmentId: objectId.optional().describe('Id of the attached document, if there is one'),
    }),
    run: async (ctx, input) => {
      const invoice = await invoices.createInvoice(ctx, invoices.invoiceInput.parse(input));
      return { result: invoice, cards: [{ type: 'invoice', id: invoice.id }] };
    },
  }),
  create_invoice_payment_request: tool({
    description: 'Prepare payment of a draft invoice. The recipient address and amount come from the saved vendor and invoice. The result is a draft that still needs submit_payment_for_approval.',
    permission: 'payments:create', input: z.object({ invoiceId: objectId }),
    run: async (ctx, { invoiceId }) => {
      const request = await invoices.requestInvoicePayment(ctx, invoiceId, 'draft');
      const id = String(request._id);
      return { result: await requestSummary(ctx, id), cards: [{ type: 'payment', id }] };
    },
  }),
  create_individual_payment_request: tool({
    description: 'Prepare a one-off payment to one existing person or vendor. The wallet address comes from their saved record. If a possible_duplicate error comes back, tell the user and only retry with confirmDuplicate after they explicitly agree.',
    permission: 'payments:create',
    input: z.object({
      payeeType: z.enum(['employee', 'vendor']), payeeId: objectId, amount, currency, purpose: text(200).describe('Appears on the receipt, e.g. "December 2026 remuneration"'),
      category: z.enum(CATEGORIES).optional(), confirmDuplicate: z.boolean().default(false),
    }),
    run: async (ctx, input, call) => {
      const request = await payments.createIndividualPayment(ctx, payments.individualPaymentInput.parse(input), `agent:${call.id}`);
      const id = String(request._id);
      return { result: await requestSummary(ctx, id), cards: [{ type: 'payment', id }] };
    },
  }),
  submit_payment_for_approval: tool({
    description: 'Send a draft payroll or draft payment request to the approvers. This does not approve or send anything. The user then reviews and approves it on the card shown in the chat.',
    permission: 'payments:create', input: z.object({ kind: z.enum(['payroll', 'payment']), id: objectId }),
    run: async (ctx, { kind, id }) => {
      const request = kind === 'payroll' ? await payroll.submitPayroll(ctx, id) : await payments.submitForApproval(ctx, id);
      const requestId = String(request._id);
      const [summary, readiness] = await Promise.all([requestSummary(ctx, requestId), payments.preflightRequest(ctx, requestId).catch(() => null)]);
      return { result: { ...summary, readiness }, cards: [{ type: 'payment', id: requestId }] };
    },
  }),
  get_transaction_status: tool({
    description: 'Current status of a payment request and its Stellar transactions, checked against the ledger. Use this before saying whether a payment went through.',
    permission: 'finance:view', input: z.object({ paymentRequestId: objectId }),
    run: async (ctx, { paymentRequestId }) => {
      const { refreshRequest } = await import('../services/execution.service');
      await refreshRequest(ctx, paymentRequestId);
      return { result: await requestSummary(ctx, paymentRequestId), cards: [{ type: 'payment', id: paymentRequestId }] };
    },
  }),
  get_receipts: tool({
    description: 'List receipts for confirmed payments the user is allowed to see, newest first.',
    permission: 'self:view', input: z.object({ recipient: z.string().max(100).optional(), limit: z.number().int().min(1).max(50).default(10) }),
    run: async (ctx, { recipient, limit }) => ({ result: (await receipts.listReceipts(ctx)).filter((row) => byName(recipient, row.recipientName)).slice(0, limit) }),
  }),
  generate_payment_receipt: tool({
    description: 'Show a receipt in the chat with PDF and share options. Receipts exist only for payments confirmed on Stellar.',
    permission: 'self:view', input: z.object({ receipt: z.string().max(40).describe('Receipt id or number, e.g. CP-7F3K9Q2M') }),
    run: async (ctx, { receipt }) => {
      const found = await receipts.getReceipt(ctx, receipt);
      return { result: found, cards: [{ type: 'receipt', id: found.id }] };
    },
  }),
  get_my_payments: tool({
    description: "The signed-in user's own confirmed payments.",
    permission: 'self:view', input: none,
    run: async (ctx) => ({ result: await reports.myPayments(ctx) }),
  }),
  get_my_profile: tool({
    description: "The signed-in user's own team profile and pay settings.",
    permission: 'self:view', input: none,
    run: async (ctx) => ({ result: await employees.getOwnProfile(ctx) }),
  }),
} satisfies Record<string, AgentTool>;

export const toolsFor = (ctx: Ctx): ApiTool[] =>
  Object.entries(TOOLS).filter(([, definition]) => can(ctx.role, definition.permission)).map(([name, definition]) => ({
    name, description: definition.description,
    input_schema: z.toJSONSchema(definition.input, { io: 'input', unrepresentable: 'any' }) as ApiTool['input_schema'],
  }));

/** Runs one tool call. Failures go back to the model as text it can explain, never as an exception. */
export async function runTool(ctx: Ctx, call: { id: string; name: string; input: unknown }): Promise<ToolOutcome & { isError: boolean }> {
  const definition = Object.hasOwn(TOOLS, call.name) ? (TOOLS as Record<string, AgentTool>)[call.name] : undefined;
  if (!definition) return { isError: true, result: { error: `There is no tool called ${call.name}.` } };
  if (!can(ctx.role, definition.permission)) return { isError: true, result: { error: "The user's role does not allow this." } };
  const parsed = definition.input.safeParse(call.input);
  if (!parsed.success) return { isError: true, result: { error: 'Invalid input', issues: z.prettifyError(parsed.error) } };
  try {
    return { isError: false, ...await definition.run({ ...ctx, origin: 'agent' }, parsed.data as never, call) };
  } catch (error) {
    if (error instanceof AppError) return { isError: true, result: { error: error.message, code: error.code, details: error.details } };
    if (error instanceof z.ZodError) return { isError: true, result: { error: 'Invalid input', issues: z.prettifyError(error) } };
    console.error(`Agent tool ${call.name} failed`, error);
    return { isError: true, result: { error: 'Something went wrong while doing that.' } };
  }
}
