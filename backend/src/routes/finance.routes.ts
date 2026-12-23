import { Router } from 'express';
import { z } from 'zod';
import { badRequest } from '../http/errors';
import { body, file, query, reply } from '../http/reply';
import { extractInvoice } from '../integrations/ai/client';
import { expenseReportPdf, paymentReportPdf, receiptPdf } from '../integrations/pdf/documents';
import { upload } from '../middleware/upload';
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

const idOf = (row: { _id: unknown }) => String(row._id);

/** Mounted at /organizations/:orgId, after the caller's membership is loaded. */
export const financeRoutes = Router();

financeRoutes.get('/dashboard', reply((request) => reports.dashboard(request.ctx, query(request, z.object({ currency: currency.default('USDC') })).currency)));

/* Team */
financeRoutes.get('/employees', reply(({ ctx }) => employees.listEmployees(ctx)));
financeRoutes.post('/employees', reply(async (request) => employees.createEmployee(request.ctx, body(request, employees.employeeInput))));
financeRoutes.get('/employees/:id', reply(async ({ ctx, params }) => {
  const employee = await employees.getEmployee(ctx, params.id);
  const history = await reports.expenseReport(ctx, { employeeId: params.id, currency: employee.currency });
  return { ...employee, payments: history.expenses, totalPaid: history.verified };
}));
financeRoutes.put('/employees/:id', reply(async (request) => employees.updateEmployee(request.ctx, request.params.id, body(request, employees.employeeInput))));
financeRoutes.get('/me/profile', reply(({ ctx }) => employees.getOwnProfile(ctx)));
financeRoutes.patch('/me/profile', reply(async (request) => employees.updateOwnProfile(request.ctx, body(request, employees.ownProfileInput))));
financeRoutes.get('/me/payments', reply(({ ctx }) => reports.myPayments(ctx)));

/* Wallets */
financeRoutes.get('/wallets', reply(({ ctx }) => wallets.getTreasury(ctx)));
financeRoutes.post('/wallets/challenge', reply(async (request) => wallets.createChallenge(request.ctx, body(request, wallets.challengeInput))));
financeRoutes.post('/wallets', reply(async (request) => wallets.connectTreasury(request.ctx, body(request, wallets.connectInput))));
financeRoutes.post('/me/wallet', reply(async (request) => wallets.connectOwnWallet(request.ctx, body(request, wallets.connectInput))));
financeRoutes.post('/wallets/:id/primary', reply(({ ctx, params }) => wallets.makePrimary(ctx, params.id)));
financeRoutes.delete('/wallets/:id', reply(({ ctx, params }) => wallets.disconnectWallet(ctx, params.id)));

/* Vendors, documents, invoices */
financeRoutes.get('/vendors', reply(({ ctx }) => vendors.listVendors(ctx)));
financeRoutes.post('/vendors', reply(async (request) => vendors.createVendor(request.ctx, body(request, vendors.vendorInput))));
financeRoutes.put('/vendors/:id', reply(async (request) => vendors.updateVendor(request.ctx, request.params.id, body(request, vendors.vendorInput))));
financeRoutes.post('/attachments', upload.single('file'), reply(({ ctx, file: uploaded }) => {
  if (!uploaded) throw badRequest('Choose a file to upload.');
  return attachments.saveAttachment(ctx, { name: uploaded.originalname, data: uploaded.buffer });
}));
financeRoutes.get('/attachments/:id', reply(async ({ ctx, params }, res) => {
  const { data, mimeType, filename } = await attachments.loadAttachment(ctx, params.id);
  return file(res, data, mimeType, filename, 'inline');
}));
financeRoutes.post('/attachments/:id/extract', reply(async ({ ctx, params }) => {
  await rateLimit(`extract:${ctx.actor.id}`, 30, 3600);
  const { data, mimeType } = await attachments.loadAttachment(ctx, params.id);
  return extractInvoice(mimeType, data);
}));
financeRoutes.get('/invoices', reply((request) => invoices.listInvoices(request.ctx, query(request, invoices.invoiceQuery))));
financeRoutes.post('/invoices', reply(async (request) => invoices.createInvoice(request.ctx, body(request, invoices.invoiceInput))));
financeRoutes.get('/invoices/:id', reply(({ ctx, params }) => invoices.getInvoice(ctx, params.id)));
financeRoutes.put('/invoices/:id', reply(async (request) => invoices.updateInvoice(request.ctx, request.params.id, body(request, invoices.invoiceInput))));
financeRoutes.post('/invoices/:id/request-payment', reply(async ({ ctx, params }) => ({ id: idOf(await invoices.requestInvoicePayment(ctx, params.id)) })));

/* Payroll */
financeRoutes.get('/payrolls', reply(({ ctx }) => payroll.listPayrolls(ctx)));
financeRoutes.post('/payrolls', reply(async (request) => payroll.createPayroll(request.ctx, body(request, payroll.payrollInput))));
financeRoutes.get('/payrolls/:id', reply(({ ctx, params }) => payroll.getPayroll(ctx, params.id)));
financeRoutes.delete('/payrolls/:id', reply(({ ctx, params }) => payroll.discardPayroll(ctx, params.id)));
financeRoutes.get('/payrolls/:id/preflight', reply(({ ctx, params }) => payroll.preflightPayroll(ctx, params.id)));
financeRoutes.patch('/payrolls/:id/items/:itemId', reply(async (request) => payroll.updatePayrollItem(request.ctx, request.params.id, request.params.itemId, body(request, payroll.payrollItemInput))));
financeRoutes.delete('/payrolls/:id/items/:itemId', reply(({ ctx, params }) => payroll.removePayrollItem(ctx, params.id, params.itemId)));
financeRoutes.post('/payrolls/:id/submit', reply(async ({ ctx, params }) => ({ id: idOf(await payroll.submitPayroll(ctx, params.id)) })));

/* Payment requests: draft, approve, prepare, sign, verify */
financeRoutes.get('/payment-requests', reply((request) => payments.listRequests(request.ctx, query(request, payments.paymentQuery))));
financeRoutes.post('/payment-requests', reply(async (request) => {
  const key = request.get('idempotency-key')?.slice(0, 100);
  const created = await payments.createIndividualPayment(request.ctx, body(request, payments.individualPaymentInput), key ? `web:${request.actor.id}:${key}` : undefined);
  return { id: idOf(created) };
}));
financeRoutes.get('/payment-requests/:id', reply(({ ctx, params }) => payments.getRequest(ctx, params.id)));
financeRoutes.get('/payment-requests/:id/preflight', reply(({ ctx, params }) => payments.preflightRequest(ctx, params.id)));
financeRoutes.post('/payment-requests/:id/submit', reply(async ({ ctx, params }) => ({ id: idOf(await payments.submitForApproval(ctx, params.id)) })));
financeRoutes.post('/payment-requests/:id/approve', reply(async (request) => {
  await payments.approveRequest(request.ctx, request.params.id, body(request, payments.decisionInput));
  return payments.getRequest(request.ctx, request.params.id);
}));
financeRoutes.post('/payment-requests/:id/reject', reply(async (request) => {
  const input = body(request, payments.decisionInput);
  await execution.refreshRequest(request.ctx, request.params.id);
  await payments.rejectRequest(request.ctx, request.params.id, input);
  return payments.getRequest(request.ctx, request.params.id);
}));
financeRoutes.post('/payment-requests/:id/prepare', reply(async (request) => execution.prepareExecution(request.ctx, request.params.id, body(request, execution.prepareInput))));
financeRoutes.post('/payment-requests/:id/refresh', reply(async ({ ctx, params }) => {
  await execution.refreshRequest(ctx, params.id);
  return payments.getRequest(ctx, params.id);
}));
financeRoutes.get('/payment-requests/:id/report.pdf', reply(async ({ ctx, params }, res) => {
  const request = await payments.getRequest(ctx, params.id);
  return file(res, await paymentReportPdf(ctx.org.name, request), 'application/pdf', `${request.reference}.pdf`);
}));
financeRoutes.get('/transactions', reply((request) => reports.listTransactions(request.ctx, query(request, reports.transactionQuery))));
financeRoutes.post('/transactions/:id/submit', reply(async (request) => execution.submitSigned(request.ctx, request.params.id, body(request, execution.submitInput))));

/* Receipts */
financeRoutes.get('/receipts', reply(({ ctx }) => receipts.listReceipts(ctx)));
financeRoutes.get('/receipts/:id', reply(({ ctx, params }) => receipts.getReceipt(ctx, params.id)));
financeRoutes.get('/receipts/:id/pdf', reply(async ({ ctx, params }, res) => {
  const receipt = await receipts.getReceipt(ctx, params.id);
  return file(res, await receiptPdf(receipt), 'application/pdf', `CrewPay-receipt-${receipt.number}.pdf`);
}));
financeRoutes.post('/receipts/:id/share', reply(({ ctx, params }) => receipts.shareReceipt(ctx, params.id)));
financeRoutes.delete('/receipts/:id/share', reply(({ ctx, params }) => receipts.unshareReceipt(ctx, params.id)));

/* Expenses and reports */
financeRoutes.get('/expenses', reply((request) => reports.expenseReport(request.ctx, query(request, reports.expenseQuery))));
financeRoutes.post('/expenses', reply(async (request) => reports.createExpense(request.ctx, body(request, reports.expenseInput))));
financeRoutes.delete('/expenses/:id', reply(({ ctx, params }) => reports.deleteExpense(ctx, params.id)));
financeRoutes.get('/reports/expenses.csv', reply(async (request, res) => file(res, `\uFEFF${await reports.expenseCsv(request.ctx, query(request, reports.expenseQuery))}`, 'text/csv; charset=utf-8', 'crewpay-expenses.csv')));
financeRoutes.get('/reports/expenses.pdf', reply(async (request, res) => {
  const report = await reports.expenseReport(request.ctx, query(request, reports.expenseQuery));
  return file(res, await expenseReportPdf(request.ctx.org.name, report), 'application/pdf', 'crewpay-expenses.pdf');
}));

/** Mounted at /public. No sign-in: the token in the address is the secret. */
export const publicRoutes = Router();

publicRoutes.get('/receipts/:token', reply(({ params }) => receipts.getSharedReceipt(params.token)));
publicRoutes.get('/receipts/:token/pdf', reply(async ({ params }, res) => {
  const receipt = await receipts.getSharedReceipt(params.token);
  return file(res, await receiptPdf(receipt), 'application/pdf', `CrewPay-receipt-${receipt.number}.pdf`);
}));
