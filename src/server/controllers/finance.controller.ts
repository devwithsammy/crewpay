import { badRequest } from '../http/errors';
import { body, file, open, org, query, type Routes } from '../http/router';
import { extractInvoice } from '../integrations/ai/client';
import { expenseReportPdf, paymentReportPdf, receiptPdf } from '../integrations/pdf/documents';
import * as attachments from '../services/attachments.service';
import { rateLimit } from '../services/auth.service';
import * as employees from '../services/employees.service';
import * as execution from '../services/execution.service';
import * as invoices from '../services/invoices.service';
import * as payments from '../services/payments.service';
import * as payroll from '../services/payroll.service';
import * as receipts from '../services/receipts.service';
import * as reports from '../services/reports.service';
import * as vendors from '../services/vendors.service';
import * as wallets from '../services/wallets.service';
import { currency } from '../services/validation';
import { z } from 'zod';

const at = <P extends string>(path: P) => `/organizations/:orgId${path}` as const;
const idOf = (row: { _id: unknown }) => String(row._id);

export const financeRoutes: Routes = {
  [`GET ${at('/dashboard')}`]: org((request) => reports.dashboard(request.ctx, query(request, z.object({ currency: currency.default('USDC') })).currency)),

  /* Team */
  [`GET ${at('/employees')}`]: org(({ ctx }) => employees.listEmployees(ctx)),
  [`POST ${at('/employees')}`]: org(async (request) => employees.createEmployee(request.ctx, await body(request, employees.employeeInput))),
  [`GET ${at('/employees/:id')}`]: org(async ({ ctx, params }) => {
    const employee = await employees.getEmployee(ctx, params.id);
    const history = await reports.expenseReport(ctx, { employeeId: params.id, currency: employee.currency });
    return { ...employee, payments: history.expenses, totalPaid: history.verified };
  }),
  [`PUT ${at('/employees/:id')}`]: org(async (request) => employees.updateEmployee(request.ctx, request.params.id, await body(request, employees.employeeInput))),
  [`GET ${at('/me/profile')}`]: org(({ ctx }) => employees.getOwnProfile(ctx)),
  [`PATCH ${at('/me/profile')}`]: org(async (request) => employees.updateOwnProfile(request.ctx, await body(request, employees.ownProfileInput))),
  [`GET ${at('/me/payments')}`]: org(({ ctx }) => reports.myPayments(ctx)),

  /* Wallets */
  [`GET ${at('/wallets')}`]: org(({ ctx }) => wallets.getTreasury(ctx)),
  [`POST ${at('/wallets/challenge')}`]: org(async (request) => wallets.createChallenge(request.ctx, await body(request, wallets.challengeInput))),
  [`POST ${at('/wallets')}`]: org(async (request) => wallets.connectTreasury(request.ctx, await body(request, wallets.connectInput))),
  [`POST ${at('/me/wallet')}`]: org(async (request) => wallets.connectOwnWallet(request.ctx, await body(request, wallets.connectInput))),
  [`POST ${at('/wallets/:id/primary')}`]: org(({ ctx, params }) => wallets.makePrimary(ctx, params.id)),
  [`DELETE ${at('/wallets/:id')}`]: org(({ ctx, params }) => wallets.disconnectWallet(ctx, params.id)),

  /* Vendors, documents, invoices */
  [`GET ${at('/vendors')}`]: org(({ ctx }) => vendors.listVendors(ctx)),
  [`POST ${at('/vendors')}`]: org(async (request) => vendors.createVendor(request.ctx, await body(request, vendors.vendorInput))),
  [`PUT ${at('/vendors/:id')}`]: org(async (request) => vendors.updateVendor(request.ctx, request.params.id, await body(request, vendors.vendorInput))),
  [`POST ${at('/attachments')}`]: org(async ({ req, ctx }) => {
    const upload = (await req.formData().catch(() => null))?.get('file');
    if (!(upload instanceof File)) throw badRequest('Choose a file to upload.');
    return attachments.saveAttachment(ctx, upload);
  }),
  [`GET ${at('/attachments/:id')}`]: org(async ({ ctx, params }) => {
    const { data, mimeType, filename } = await attachments.loadAttachment(ctx, params.id);
    return file(data, mimeType, filename, 'inline');
  }),
  [`POST ${at('/attachments/:id/extract')}`]: org(async ({ ctx, params }) => {
    await rateLimit(`extract:${ctx.actor.id}`, 30, 3600);
    const { data, mimeType } = await attachments.loadAttachment(ctx, params.id);
    return extractInvoice(mimeType, data);
  }),
  [`GET ${at('/invoices')}`]: org((request) => invoices.listInvoices(request.ctx, query(request, invoices.invoiceQuery))),
  [`POST ${at('/invoices')}`]: org(async (request) => invoices.createInvoice(request.ctx, await body(request, invoices.invoiceInput))),
  [`GET ${at('/invoices/:id')}`]: org(({ ctx, params }) => invoices.getInvoice(ctx, params.id)),
  [`PUT ${at('/invoices/:id')}`]: org(async (request) => invoices.updateInvoice(request.ctx, request.params.id, await body(request, invoices.invoiceInput))),
  [`POST ${at('/invoices/:id/request-payment')}`]: org(async ({ ctx, params }) => ({ id: idOf(await invoices.requestInvoicePayment(ctx, params.id)) })),

  /* Payroll */
  [`GET ${at('/payrolls')}`]: org(({ ctx }) => payroll.listPayrolls(ctx)),
  [`POST ${at('/payrolls')}`]: org(async (request) => payroll.createPayroll(request.ctx, await body(request, payroll.payrollInput))),
  [`GET ${at('/payrolls/:id')}`]: org(({ ctx, params }) => payroll.getPayroll(ctx, params.id)),
  [`DELETE ${at('/payrolls/:id')}`]: org(({ ctx, params }) => payroll.discardPayroll(ctx, params.id)),
  [`GET ${at('/payrolls/:id/preflight')}`]: org(({ ctx, params }) => payroll.preflightPayroll(ctx, params.id)),
  [`PATCH ${at('/payrolls/:id/items/:itemId')}`]: org(async (request) => payroll.updatePayrollItem(request.ctx, request.params.id, request.params.itemId, await body(request, payroll.payrollItemInput))),
  [`DELETE ${at('/payrolls/:id/items/:itemId')}`]: org(({ ctx, params }) => payroll.removePayrollItem(ctx, params.id, params.itemId)),
  [`POST ${at('/payrolls/:id/submit')}`]: org(async ({ ctx, params }) => ({ id: idOf(await payroll.submitPayroll(ctx, params.id)) })),

  /* Payment requests: draft, approve, prepare, sign, verify */
  [`GET ${at('/payment-requests')}`]: org((request) => payments.listRequests(request.ctx, query(request, payments.paymentQuery))),
  [`POST ${at('/payment-requests')}`]: org(async (request) => {
    const key = request.req.headers.get('idempotency-key')?.slice(0, 100);
    const created = await payments.createIndividualPayment(request.ctx, await body(request, payments.individualPaymentInput), key ? `web:${request.actor.id}:${key}` : undefined);
    return { id: idOf(created) };
  }),
  [`GET ${at('/payment-requests/:id')}`]: org(({ ctx, params }) => payments.getRequest(ctx, params.id)),
  [`GET ${at('/payment-requests/:id/preflight')}`]: org(({ ctx, params }) => payments.preflightRequest(ctx, params.id)),
  [`POST ${at('/payment-requests/:id/submit')}`]: org(async ({ ctx, params }) => ({ id: idOf(await payments.submitForApproval(ctx, params.id)) })),
  [`POST ${at('/payment-requests/:id/approve')}`]: org(async (request) => {
    await payments.approveRequest(request.ctx, request.params.id, await body(request, payments.decisionInput));
    return payments.getRequest(request.ctx, request.params.id);
  }),
  [`POST ${at('/payment-requests/:id/reject')}`]: org(async (request) => {
    const input = await body(request, payments.decisionInput);
    await execution.refreshRequest(request.ctx, request.params.id);
    await payments.rejectRequest(request.ctx, request.params.id, input);
    return payments.getRequest(request.ctx, request.params.id);
  }),
  [`POST ${at('/payment-requests/:id/prepare')}`]: org(async (request) => execution.prepareExecution(request.ctx, request.params.id, await body(request, execution.prepareInput))),
  [`POST ${at('/payment-requests/:id/refresh')}`]: org(async ({ ctx, params }) => {
    await execution.refreshRequest(ctx, params.id);
    return payments.getRequest(ctx, params.id);
  }),
  [`GET ${at('/payment-requests/:id/report.pdf')}`]: org(async ({ ctx, params }) => {
    const request = await payments.getRequest(ctx, params.id);
    return file(await paymentReportPdf(ctx.org.name, request), 'application/pdf', `${request.reference}.pdf`);
  }),
  [`GET ${at('/transactions')}`]: org((request) => reports.listTransactions(request.ctx, query(request, reports.transactionQuery))),
  [`POST ${at('/transactions/:id/submit')}`]: org(async (request) => execution.submitSigned(request.ctx, request.params.id, await body(request, execution.submitInput))),

  /* Receipts */
  [`GET ${at('/receipts')}`]: org(({ ctx }) => receipts.listReceipts(ctx)),
  [`GET ${at('/receipts/:id')}`]: org(({ ctx, params }) => receipts.getReceipt(ctx, params.id)),
  [`GET ${at('/receipts/:id/pdf')}`]: org(async ({ ctx, params }) => {
    const receipt = await receipts.getReceipt(ctx, params.id);
    return file(await receiptPdf(receipt), 'application/pdf', `CrewPay-receipt-${receipt.number}.pdf`);
  }),
  [`POST ${at('/receipts/:id/share')}`]: org(({ ctx, params }) => receipts.shareReceipt(ctx, params.id)),
  [`DELETE ${at('/receipts/:id/share')}`]: org(({ ctx, params }) => receipts.unshareReceipt(ctx, params.id)),
  'GET /public/receipts/:token': open(({ params }) => receipts.getSharedReceipt(params.token)),
  'GET /public/receipts/:token/pdf': open(async ({ params }) => {
    const receipt = await receipts.getSharedReceipt(params.token);
    return file(await receiptPdf(receipt), 'application/pdf', `CrewPay-receipt-${receipt.number}.pdf`);
  }),

  /* Expenses and reports */
  [`GET ${at('/expenses')}`]: org((request) => reports.expenseReport(request.ctx, query(request, reports.expenseQuery))),
  [`POST ${at('/expenses')}`]: org(async (request) => reports.createExpense(request.ctx, await body(request, reports.expenseInput))),
  [`DELETE ${at('/expenses/:id')}`]: org(({ ctx, params }) => reports.deleteExpense(ctx, params.id)),
  [`GET ${at('/reports/expenses.csv')}`]: org(async (request) => file(`\uFEFF${await reports.expenseCsv(request.ctx, query(request, reports.expenseQuery))}`, 'text/csv; charset=utf-8', 'crewpay-expenses.csv')),
  [`GET ${at('/reports/expenses.pdf')}`]: org(async (request) => {
    const report = await reports.expenseReport(request.ctx, query(request, reports.expenseQuery));
    return file(await expenseReportPdf(request.ctx.org.name, report), 'application/pdf', 'crewpay-expenses.pdf');
  }),
};
