/**
 * Everything the frontend may know about this API: types only, so no server code reaches the browser.
 * Change a service's return value and the frontend stops compiling until it is updated too.
 */
export type { AgentEvent, getConversation, listConversations } from './agent/agent.service';
export type { InvoiceExtraction } from './integrations/ai/extraction';
export type { listAudit } from './services/audit.service';
export type { employeeDto } from './services/employees.service';
export type { getInvoice } from './services/invoices.service';
export type { listMembers } from './services/members.service';
export type { listRequests, PaymentRequestDto } from './services/payments.service';
export type { createPayroll, getPayroll, listPayrolls } from './services/payroll.service';
export type { preflight } from './services/preflight.service';
export type { ReceiptDto } from './services/receipts.service';
export type { dashboard, ExpenseReport, listTransactions, myPayments } from './services/reports.service';
export type { vendorDto } from './services/vendors.service';
export type { getTreasury } from './services/wallets.service';
