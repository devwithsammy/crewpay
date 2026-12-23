import { z } from 'zod';
import { PERMISSIONS, type Permission } from '@crewpay/shared/permissions';
import { messageInput } from '../agent/agent.service';
import { SESSION_COOKIE } from '../http/session';
import { auditQuery } from '../services/audit.service';
import { loginInput, profileInput, registerInput } from '../services/auth.service';
import { employeeInput, ownProfileInput } from '../services/employees.service';
import { prepareInput, submitInput } from '../services/execution.service';
import { invoiceInput, invoiceQuery } from '../services/invoices.service';
import { inviteInput, roleInput } from '../services/members.service';
import { createOrgInput, updateOrgInput } from '../services/organizations.service';
import { decisionInput, individualPaymentInput, paymentQuery } from '../services/payments.service';
import { payrollInput, payrollItemInput } from '../services/payroll.service';
import { expenseInput, expenseQuery, transactionQuery } from '../services/reports.service';
import { currency } from '../services/validation';
import { vendorInput } from '../services/vendors.service';
import { challengeInput, connectInput } from '../services/wallets.service';
import * as out from './schemas';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Failure = 400 | 403 | 404 | 409 | 422 | 429 | 503;
export interface Operation {
  method: Method;
  path: string;
  tag: string;
  summary: string;
  description?: string;
  /** open: no session. user: any signed-in person. Otherwise the permission a role needs in the organization. */
  access: 'open' | 'user' | Permission;
  query?: z.ZodType;
  body?: { schema: z.ZodType; example: unknown };
  upload?: boolean;
  headers?: Record<string, string>;
  /** Null means the endpoint answers { "data": null }. */
  returns: z.ZodType | null | { type: string; description: string };
  fails?: Partial<Record<Failure, string>>;
}

const ID = '665f1c2e9b1d8a0012a4c3f7';
const WALLET = 'GA4P4O34J4DHDQIBC7EKPY5MRN7NAZ2ZL3L7GZKISQAJXQSN2B6FTKXE';
const ORG = '/organizations/{orgId}';
const list = (item: z.ZodType) => z.array(item);
const pdf = { type: 'application/pdf', description: 'PDF file' };
const stellarDown = { 503: 'Stellar could not be reached' };

const employeeExample = {
  fullName: 'Amara Osei', email: 'amara@example.com', jobTitle: 'Designer', employmentType: 'employee', department: 'Product', walletAddress: WALLET,
  amount: '125.50', currency: 'USDC', frequency: 'monthly', status: 'active',
};
const vendorExample = { name: 'Northwind Hosting', email: 'billing@northwind.example', category: 'Infrastructure', walletAddress: WALLET };
const invoiceExample = { vendorId: ID, invoiceNumber: 'NW-2042', amount: '2.40', currency: 'USDC', issueDate: '2026-12-01', dueDate: '2026-12-31', description: 'December hosting', category: 'Infrastructure' };
const connectExample = { address: WALLET, label: 'Treasury', provider: 'freighter', signedXdr: 'AAAAAgAAAAA...' };

/** Every endpoint, in the order the documentation shows them. tests/docs.test.ts fails if a route is missing here. */
export const operations: Operation[] = [
  { method: 'get', path: '/health', tag: 'System', summary: 'Check that the API is up', access: 'open', returns: out.Health },

  { method: 'post', path: '/auth/register', tag: 'Account', summary: 'Create an account', description: 'Signs you in by setting the session cookie. 20 attempts per hour per address.', access: 'open', body: { schema: registerInput, example: { name: 'Dana Whitfield', email: 'dana@example.com', password: 'a-long-password' } }, returns: out.Session, fails: { 409: 'This email already has an account', 429: 'Too many attempts' } },
  { method: 'post', path: '/auth/login', tag: 'Account', summary: 'Sign in', description: 'Sets the session cookie, which your browser then sends with every request on this page. 10 attempts per email every 15 minutes.', access: 'open', body: { schema: loginInput, example: { email: 'owner@demo.crewpay.example', password: 'your DEMO_PASSWORD' } }, returns: out.Session, fails: { 429: 'Too many attempts' } },
  { method: 'post', path: '/auth/logout', tag: 'Account', summary: 'Sign out on this device', access: 'open', returns: null },
  { method: 'post', path: '/auth/logout-everywhere', tag: 'Account', summary: 'Sign out on every device', access: 'user', returns: null },
  { method: 'get', path: '/me', tag: 'Account', summary: 'Who you are, and your organizations', description: 'Start here after signing in: it gives you the `orgId` that most endpoints need.', access: 'user', returns: out.Me },
  { method: 'patch', path: '/me', tag: 'Account', summary: 'Change your name', access: 'user', body: { schema: profileInput, example: { name: 'Dana W.' } }, returns: out.User },

  { method: 'post', path: '/organizations', tag: 'Organizations', summary: 'Create an organization', description: 'You become its owner.', access: 'user', body: { schema: createOrgInput, example: { name: 'Lumen Labs' } }, returns: out.Organization },
  { method: 'patch', path: ORG, tag: 'Organizations', summary: 'Change the name or approval policy', description: 'A new policy applies to payments submitted from now on, not to those already waiting.', access: 'org:manage', body: { schema: updateOrgInput, example: { approvalPolicy: { mode: 'two', allowOwnerSelfApproval: false } } }, returns: out.Organization },
  { method: 'get', path: `${ORG}/members`, tag: 'Organizations', summary: 'List members and pending invitations', access: 'finance:view', returns: out.Members },
  { method: 'patch', path: `${ORG}/members/{userId}`, tag: 'Organizations', summary: 'Change someone\'s role', access: 'roles:assign', body: { schema: roleInput, example: { role: 'approver' } }, returns: null },
  { method: 'delete', path: `${ORG}/members/{userId}`, tag: 'Organizations', summary: 'Remove a member', description: 'Only an owner can remove someone above the `member` role.', access: 'members:manage', returns: null, fails: { 422: 'This is the last owner' } },
  { method: 'post', path: `${ORG}/invitations`, tag: 'Organizations', summary: 'Create an invitation link', description: 'CrewPay does not send email: share the returned `url` yourself. It works once and lasts 7 days. Only an owner can invite someone above the `member` role.', access: 'members:manage', body: { schema: inviteInput, example: { email: 'new@example.com', role: 'member' } }, returns: out.Invitation, fails: { 409: 'Already a member' } },
  { method: 'delete', path: `${ORG}/invitations/{id}`, tag: 'Organizations', summary: 'Cancel an invitation', access: 'members:manage', returns: null },
  { method: 'get', path: '/invitations/{token}', tag: 'Organizations', summary: 'See what an invitation is for', access: 'open', returns: out.InvitationPreview, fails: { 404: 'Expired, used or cancelled' } },
  { method: 'post', path: '/invitations/{token}/accept', tag: 'Organizations', summary: 'Accept an invitation', access: 'user', returns: out.Joined, fails: { 403: 'The invitation is for a different email', 404: 'Expired, used or cancelled', 409: 'Already a member' } },
  { method: 'get', path: `${ORG}/audit-logs`, tag: 'Organizations', summary: 'Read the activity log', description: '30 entries per page, newest first.', access: 'audit:view', query: auditQuery, returns: out.AuditPage },

  { method: 'get', path: `${ORG}/employees`, tag: 'Team', summary: 'List employees and contractors', access: 'finance:view', returns: list(out.Employee) },
  { method: 'post', path: `${ORG}/employees`, tag: 'Team', summary: 'Add someone to the team', access: 'employees:manage', body: { schema: employeeInput, example: employeeExample }, returns: out.Employee, fails: { 409: 'This email is already on the team' } },
  { method: 'get', path: `${ORG}/employees/{id}`, tag: 'Team', summary: 'Get one person with their payments', access: 'finance:view', returns: out.EmployeeDetail },
  { method: 'put', path: `${ORG}/employees/{id}`, tag: 'Team', summary: 'Update someone', description: 'Replaces the record: optional fields you leave out are cleared.', access: 'employees:manage', body: { schema: employeeInput, example: employeeExample }, returns: out.Employee, fails: { 409: 'This email is already on the team' } },

  { method: 'get', path: `${ORG}/me/profile`, tag: 'My pay', summary: 'Your own payroll record', description: 'Null when your account is not linked to a payroll record.', access: 'self:view', returns: out.OwnProfile.nullable() },
  { method: 'patch', path: `${ORG}/me/profile`, tag: 'My pay', summary: 'Change your name or wallet', access: 'self:view', body: { schema: ownProfileInput, example: { fullName: 'Amara Osei', walletAddress: WALLET } }, returns: out.OwnProfile.nullable() },
  { method: 'get', path: `${ORG}/me/payments`, tag: 'My pay', summary: 'Payments you have received', access: 'self:view', returns: list(out.OwnPayment) },
  { method: 'post', path: `${ORG}/me/wallet`, tag: 'My pay', summary: 'Prove and save your own wallet', description: 'Get a challenge first, then sign it. See **Wallets**.', access: 'self:view', body: { schema: connectInput, example: { ...connectExample, label: 'My wallet' } }, returns: null },

  { method: 'get', path: `${ORG}/wallets`, tag: 'Wallets', summary: 'Treasury wallets with live balances', access: 'finance:view', returns: out.Treasury },
  { method: 'post', path: `${ORG}/wallets/challenge`, tag: 'Wallets', summary: 'Step 1: get something to sign', description: 'Returns a transaction that cannot move money. Sign it in the wallet within 15 minutes to prove you control it.', access: 'self:view', body: { schema: challengeInput, example: { address: WALLET } }, returns: out.Challenge },
  { method: 'post', path: `${ORG}/wallets`, tag: 'Wallets', summary: 'Step 2: connect a treasury wallet', description: 'Send the signed challenge. Never send a secret key.', access: 'wallets:manage', body: { schema: connectInput, example: connectExample }, returns: out.Wallet, fails: { 409: 'Already connected' } },
  { method: 'post', path: `${ORG}/wallets/{id}/primary`, tag: 'Wallets', summary: 'Make this the primary wallet', access: 'wallets:manage', returns: null },
  { method: 'delete', path: `${ORG}/wallets/{id}`, tag: 'Wallets', summary: 'Disconnect a wallet', access: 'wallets:manage', returns: null, fails: { 409: 'A payment from it is still being confirmed' } },

  { method: 'get', path: `${ORG}/vendors`, tag: 'Vendors and invoices', summary: 'List vendors', access: 'finance:view', returns: list(out.Vendor) },
  { method: 'post', path: `${ORG}/vendors`, tag: 'Vendors and invoices', summary: 'Add a vendor', access: 'vendors:manage', body: { schema: vendorInput, example: vendorExample }, returns: out.Vendor, fails: { 409: 'A vendor with this name exists' } },
  { method: 'put', path: `${ORG}/vendors/{id}`, tag: 'Vendors and invoices', summary: 'Update a vendor', access: 'vendors:manage', body: { schema: vendorInput, example: vendorExample }, returns: out.Vendor, fails: { 409: 'A vendor with this name exists' } },
  { method: 'post', path: `${ORG}/attachments`, tag: 'Vendors and invoices', summary: 'Upload a document', description: 'PDF, PNG, JPEG or WebP, up to 4 MB. The type is checked from the contents, not the name.', access: 'invoices:manage', upload: true, returns: out.Attachment },
  { method: 'get', path: `${ORG}/attachments/{id}`, tag: 'Vendors and invoices', summary: 'Open a document', access: 'finance:view', returns: { type: 'application/octet-stream', description: 'The file, with its own content type' } },
  { method: 'post', path: `${ORG}/attachments/{id}/extract`, tag: 'Vendors and invoices', summary: 'Read an invoice document into fields', description: 'Nothing is saved: check the fields, then create the invoice. In demo mode only the sample invoice can be read. 30 per hour.', access: 'finance:view', returns: out.InvoiceExtraction, fails: { 422: 'The document could not be read', 429: 'Too many attempts', 503: 'The AI service is not available' } },
  { method: 'get', path: `${ORG}/invoices`, tag: 'Vendors and invoices', summary: 'List invoices', access: 'finance:view', query: invoiceQuery, returns: list(out.Invoice) },
  { method: 'post', path: `${ORG}/invoices`, tag: 'Vendors and invoices', summary: 'Add an invoice', access: 'invoices:manage', body: { schema: invoiceInput, example: invoiceExample }, returns: out.Invoice, fails: { 409: 'This vendor already has that invoice number' } },
  { method: 'get', path: `${ORG}/invoices/{id}`, tag: 'Vendors and invoices', summary: 'Get one invoice', access: 'finance:view', returns: out.Invoice },
  { method: 'put', path: `${ORG}/invoices/{id}`, tag: 'Vendors and invoices', summary: 'Update an invoice', description: 'Only a draft or rejected invoice. It becomes a draft again.', access: 'invoices:manage', body: { schema: invoiceInput, example: invoiceExample }, returns: out.Invoice, fails: { 409: 'Already in approval, or a duplicate number' } },
  { method: 'post', path: `${ORG}/invoices/{id}/request-payment`, tag: 'Vendors and invoices', summary: 'Send an invoice for payment approval', description: 'Returns the id of the new payment request.', access: 'payments:create', returns: out.Created, fails: { 409: 'It already has a payment, or was rejected', 422: 'The vendor has no wallet address' } },

  { method: 'get', path: `${ORG}/payrolls`, tag: 'Payroll', summary: 'List payrolls', access: 'finance:view', returns: list(out.PayrollSummary) },
  { method: 'post', path: `${ORG}/payrolls`, tag: 'Payroll', summary: 'Create a payroll draft', description: 'Leave out `employeeIds` to include every active person on this schedule and currency. The answer lists who was left out, and why.', access: 'payments:create', body: { schema: payrollInput, example: { frequency: 'monthly', period: '2026-12', currency: 'USDC', adjustments: [{ employeeId: ID, bonus: '10.00', note: 'Launch bonus' }] } }, returns: out.CreatedPayroll, fails: { 409: 'Someone was just added to another payroll for this period' } },
  { method: 'get', path: `${ORG}/payrolls/{id}`, tag: 'Payroll', summary: 'Get one payroll', access: 'finance:view', returns: out.Payroll },
  { method: 'delete', path: `${ORG}/payrolls/{id}`, tag: 'Payroll', summary: 'Discard a draft', access: 'payments:create', returns: null, fails: { 409: 'Already submitted' } },
  { method: 'get', path: `${ORG}/payrolls/{id}/preflight`, tag: 'Payroll', summary: 'Check wallets and funds before paying', access: 'finance:view', returns: out.Preflight, fails: stellarDown },
  { method: 'patch', path: `${ORG}/payrolls/{id}/items/{itemId}`, tag: 'Payroll', summary: 'Change one person\'s pay in a draft', access: 'payments:create', body: { schema: payrollItemInput, example: { bonus: '10.00', deduction: '0.00' } }, returns: out.Payroll, fails: { 409: 'Already submitted' } },
  { method: 'delete', path: `${ORG}/payrolls/{id}/items/{itemId}`, tag: 'Payroll', summary: 'Take one person out of a draft', access: 'payments:create', returns: out.Payroll, fails: { 409: 'Already submitted', 422: 'This is the only person left. Discard the payroll instead.' } },
  { method: 'post', path: `${ORG}/payrolls/{id}/submit`, tag: 'Payroll', summary: 'Send a payroll for approval', description: 'Returns the id of the new payment request.', access: 'payments:create', returns: out.Created, fails: { 409: 'Already submitted' } },

  { method: 'get', path: `${ORG}/payment-requests`, tag: 'Payments', summary: 'List payment requests', access: 'finance:view', query: paymentQuery, returns: list(out.PaymentRequestSummary) },
  { method: 'post', path: `${ORG}/payment-requests`, tag: 'Payments', summary: 'Step 1: draft a payment to one person or vendor', description: 'A similar payment in the last 7 days answers 409 `possible_duplicate`. Send `confirmDuplicate: true` to go ahead.', access: 'payments:create', headers: { 'idempotency-key': 'Any unique text. Repeating a request with the same key returns the first payment instead of making another.' }, body: { schema: individualPaymentInput, example: { payeeType: 'employee', payeeId: ID, amount: '25.00', currency: 'USDC', purpose: 'Logo design' } }, returns: out.Created, fails: { 409: 'Possible duplicate' } },
  { method: 'get', path: `${ORG}/payment-requests/{id}`, tag: 'Payments', summary: 'Get one payment with approvals and transactions', access: 'finance:view', returns: out.PaymentRequest },
  { method: 'get', path: `${ORG}/payment-requests/{id}/preflight`, tag: 'Payments', summary: 'Check wallets and funds', access: 'finance:view', returns: out.Preflight, fails: { 409: 'Everyone has been paid', ...stellarDown } },
  { method: 'post', path: `${ORG}/payment-requests/{id}/submit`, tag: 'Payments', summary: 'Step 2: send a draft for approval', access: 'payments:create', returns: out.Created, fails: { 409: 'Already submitted' } },
  { method: 'post', path: `${ORG}/payment-requests/{id}/approve`, tag: 'Payments', summary: 'Step 3: approve', description: 'Who may approve depends on the organization\'s approval policy, so an admin can too under `admin_and_owner`.', access: 'finance:view', body: { schema: decisionInput, example: { note: 'Checked against the contract' } }, returns: out.PaymentRequest, fails: { 403: 'Your role cannot approve this, or you created it', 409: 'Not waiting for approval, or already approved by you' } },
  { method: 'post', path: `${ORG}/payment-requests/{id}/reject`, tag: 'Payments', summary: 'Reject, or withdraw your own', description: 'Open to anyone who may approve it, and to the person who created it.', access: 'finance:view', body: { schema: decisionInput, example: { note: 'Wrong month' } }, returns: out.PaymentRequest, fails: { 409: 'Too late, or a transaction is still open for signing', ...stellarDown } },
  { method: 'post', path: `${ORG}/payment-requests/{id}/prepare`, tag: 'Payments', summary: 'Step 4: build the Stellar transactions', description: 'Returns unsigned transactions, one per 100 recipients, that expire after about 10 minutes. Sign each in the treasury wallet, then submit it.', access: 'payments:execute', body: { schema: prepareInput, example: { walletId: ID, skipUnpayable: false } }, returns: out.PreparedPayment, fails: { 409: 'Not approved, already paid, or still being confirmed', 422: 'Someone cannot be paid, or the treasury is short of funds. See `details`.', ...stellarDown } },
  { method: 'post', path: `${ORG}/transactions/{id}/submit`, tag: 'Payments', summary: 'Step 5: send a signed transaction', description: '**This moves funds.** Only the exact transaction from step 4, correctly signed, is accepted. Sending it twice is safe: the second call only reports where it stands. If the status is not final yet, call refresh.', access: 'payments:execute', body: { schema: submitInput, example: { signedXdr: 'AAAAAgAAAAA...' } }, returns: out.SubmitResult, fails: { 422: 'Not the approved transaction, or not signed by the treasury wallet. Nothing was sent.', ...stellarDown } },
  { method: 'post', path: `${ORG}/payment-requests/{id}/refresh`, tag: 'Payments', summary: 'Check the ledger again', access: 'finance:view', returns: out.PaymentRequest, fails: stellarDown },
  { method: 'get', path: `${ORG}/payment-requests/{id}/report.pdf`, tag: 'Payments', summary: 'Download a payment report', access: 'finance:view', returns: pdf },
  { method: 'get', path: `${ORG}/transactions`, tag: 'Payments', summary: 'List Stellar transactions', access: 'finance:view', query: transactionQuery, returns: list(out.Transaction) },

  { method: 'get', path: `${ORG}/receipts`, tag: 'Receipts', summary: 'List receipts', description: 'Members see only their own.', access: 'self:view', returns: list(out.SharedReceipt) },
  { method: 'get', path: `${ORG}/receipts/{id}`, tag: 'Receipts', summary: 'Get one receipt', description: '`id` can also be the receipt number, such as `CP-…`.', access: 'self:view', returns: out.Receipt },
  { method: 'get', path: `${ORG}/receipts/{id}/pdf`, tag: 'Receipts', summary: 'Download a receipt', access: 'self:view', returns: pdf },
  { method: 'post', path: `${ORG}/receipts/{id}/share`, tag: 'Receipts', summary: 'Create a public link', description: 'Anyone with the link can see the receipt, without signing in.', access: 'self:view', returns: out.ShareLink },
  { method: 'delete', path: `${ORG}/receipts/{id}/share`, tag: 'Receipts', summary: 'Turn off the public link', access: 'self:view', returns: null },
  { method: 'get', path: '/public/receipts/{token}', tag: 'Receipts', summary: 'Open a shared receipt', access: 'open', returns: out.SharedReceipt, fails: { 404: 'Not shared, or sharing was turned off' } },
  { method: 'get', path: '/public/receipts/{token}/pdf', tag: 'Receipts', summary: 'Download a shared receipt', access: 'open', returns: pdf, fails: { 404: 'Not shared, or sharing was turned off' } },

  { method: 'get', path: `${ORG}/dashboard`, tag: 'Reports', summary: 'Overview figures', access: 'finance:view', query: z.object({ currency: currency.default('USDC') }), returns: out.Dashboard },
  { method: 'get', path: `${ORG}/expenses`, tag: 'Reports', summary: 'Spending report', description: 'Totals separate what is confirmed on Stellar (`verified`) from manual and sample records.', access: 'finance:view', query: expenseQuery, returns: out.ExpenseReport },
  { method: 'post', path: `${ORG}/expenses`, tag: 'Reports', summary: 'Record an expense by hand', access: 'expenses:manage', body: { schema: expenseInput, example: { description: 'Train tickets', payeeName: 'Rail Co', category: 'Travel', amount: '40.25', currency: 'USDC', date: '2026-12-01' } }, returns: out.Expense },
  { method: 'delete', path: `${ORG}/expenses/{id}`, tag: 'Reports', summary: 'Delete a hand-entered expense', description: 'Confirmed payments cannot be deleted.', access: 'expenses:manage', returns: null },
  { method: 'get', path: `${ORG}/reports/expenses.csv`, tag: 'Reports', summary: 'Download spending as CSV', access: 'finance:view', query: expenseQuery, returns: { type: 'text/csv', description: 'CSV file' } },
  { method: 'get', path: `${ORG}/reports/expenses.pdf`, tag: 'Reports', summary: 'Download spending as PDF', access: 'finance:view', query: expenseQuery, returns: pdf },

  { method: 'get', path: `${ORG}/agent/conversations`, tag: 'AI agent', summary: 'List your conversations', access: 'self:view', returns: list(out.ConversationSummary) },
  { method: 'post', path: `${ORG}/agent/conversations`, tag: 'AI agent', summary: 'Start a conversation', access: 'self:view', returns: out.NewConversation },
  { method: 'get', path: `${ORG}/agent/conversations/{id}`, tag: 'AI agent', summary: 'Get a conversation with its messages', access: 'self:view', returns: out.Conversation },
  { method: 'delete', path: `${ORG}/agent/conversations/{id}`, tag: 'AI agent', summary: 'Delete a conversation', access: 'self:view', returns: null },
  {
    method: 'post', path: `${ORG}/agent/conversations/{id}/messages`, tag: 'AI agent', summary: 'Send a message and stream the answer',
    description: [
      'The answer is a stream with one JSON object per line. Swagger shows it only when it is complete. Each line has a `type`:', '',
      '- `text`: more of the answer, in `delta`', '- `step`: a new step, so start a new message', '- `tool`: the agent is using the tool in `name`',
      '- `cards`: records to show, in `cards`', '- `error`: it stopped, with the reason in `message`. The status is still 200', '- `done`: finished', '',
      'The agent can look things up, draft, and send for approval. It cannot approve or pay. 120 messages per hour.',
    ].join('\n'),
    access: 'self:view', body: { schema: messageInput, example: { text: 'Pay everyone their salaries for this month' } },
    returns: { type: 'application/x-ndjson', description: 'One JSON event per line' }, fails: { 409: 'Still working on your last message', 429: 'Too many messages' },
  },
];

const TAGS: Record<string, string> = {
  System: '', Account: 'Sign in here first. Every other section needs a session.', Organizations: 'Workspaces, members, invitations and the activity log.',
  Team: 'The people you pay.', 'My pay': 'What any member can see and change about their own pay.', Wallets: 'Connecting a wallet needs a signature on a challenge. The API never sees a secret key.',
  'Vendors and invoices': '', Payroll: 'Draft a run, check it, then send it for approval.', Payments: 'Every payment follows the same steps: draft, submit, approve, prepare, sign in your wallet, send.',
  Receipts: 'One per recipient, created only once the ledger confirms the payment.', Reports: '', 'AI agent': '',
};

/** Names for the schemas that are worth their own entry under Schemas. The rest are written in place. */
function components() {
  const requests = z.registry<{ id: string }>();
  const responses = z.registry<{ id: string }>();
  const inputs = {
    RegisterInput: registerInput, LoginInput: loginInput, OrganizationInput: createOrgInput, OrganizationUpdate: updateOrgInput, InvitationInput: inviteInput,
    EmployeeInput: employeeInput, OwnProfileInput: ownProfileInput, WalletInput: connectInput, VendorInput: vendorInput, InvoiceInput: invoiceInput, PayrollInput: payrollInput,
    PayrollItemInput: payrollItemInput, PaymentInput: individualPaymentInput, PrepareInput: prepareInput, ExpenseInput: expenseInput, AgentMessageInput: messageInput,
  };
  for (const [id, schema] of Object.entries(inputs)) requests.add(schema, { id });
  for (const [name, schema] of Object.entries(out)) responses.add(schema, { id: name });
  return { requests, responses };
}

type Json = Record<string, unknown>;
const uri = (id: string) => `#/components/schemas/${id}`;
const clean = ({ $schema: _schema, $id: _id, ...schema }: Json) => schema;

export function buildOpenApi(): Json {
  const { requests, responses } = components();
  const convert = (io: 'input' | 'output', schema: z.ZodType): Json => {
    const metadata = io === 'input' ? requests : responses;
    const known = metadata.get(schema);
    if (known) return { $ref: uri(known.id) };
    return clean(z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Json);
  };
  const schemasOf = (io: 'input' | 'output') => Object.fromEntries(
    Object.entries(z.toJSONSchema(io === 'input' ? requests : responses, { io, uri, unrepresentable: 'any' }).schemas).map(([id, schema]) => [id, clean(schema as Json)]),
  );
  const response = (schema: z.ZodType | null): Json => {
    if (!schema) return { type: 'object', required: ['data'], properties: { data: { type: 'null' } } };
    const element = schema instanceof z.ZodArray ? schema.element as z.ZodType : null;
    return { type: 'object', required: ['data'], properties: { data: element ? { type: 'array', items: convert('output', element) } : convert('output', schema) } };
  };
  const failure = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: uri('ErrorResponse') } } } });

  const paths: Record<string, Json> = {};
  for (const op of operations) {
    const inOrg = op.path.startsWith(ORG);
    const roles = op.access !== 'open' && op.access !== 'user' ? PERMISSIONS[op.access] : null;
    const queryParameters = op.query ? Object.entries((convert('input', op.query).properties ?? {}) as Record<string, Json>).map(([name, schema]) => ({ name, in: 'query', required: false, schema })) : [];
    const { returns } = op;
    const fails: Partial<Record<number, string>> = {
      ...(op.access !== 'open' && { 401: 'Not signed in' }), ...(roles && { 403: 'Your role does not allow this' }), ...(inOrg && { 404: 'Not found, or not in your organization' }),
      ...((op.body || op.query || op.upload) && { 422: 'Something in the request is not valid' }), ...op.fails,
    };
    (paths[op.path] ??= {})[op.method] = {
      tags: [op.tag], summary: op.summary, operationId: `${op.method}${op.path.replace(/\{(\w+)\}/g, 'By-$1').replace(/[^A-Za-z0-9]+(\w)/g, (_match, letter: string) => letter.toUpperCase())}`,
      description: [op.description, roles && `**Roles:** ${roles.join(', ')}`].filter(Boolean).join('\n\n'),
      ...(op.access === 'open' && { security: [] }),
      parameters: [
        ...[...op.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string' }, ...(name === 'orgId' && { description: 'From `GET /me`' }) })),
        ...queryParameters,
        ...Object.entries(op.headers ?? {}).map(([name, description]) => ({ name, in: 'header', required: false, description, schema: { type: 'string' } })),
      ],
      ...(op.body && { requestBody: { required: true, content: { 'application/json': { schema: convert('input', op.body.schema), example: op.body.example } } } }),
      ...(op.upload && { requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } } } } }),
      responses: {
        200: returns && 'type' in returns && !(returns instanceof z.ZodType)
          ? { description: returns.description, content: { [returns.type]: { schema: { type: 'string', ...(returns.type === 'application/pdf' || returns.type === 'application/octet-stream' ? { format: 'binary' } : {}) } } } }
          : { description: 'Done', content: { 'application/json': { schema: response(returns as z.ZodType | null) } } },
        ...Object.fromEntries(Object.entries(fails).map(([status, description]) => [status, failure(description!)])),
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'CrewPay API', version: '1.0.0', license: { name: 'MIT', identifier: 'MIT' },
      description: [
        'Payroll, vendor payments and reports for small teams, paid in USDC or XLM on Stellar.', '',
        '**To try it here:** 1. Run `POST /auth/login`. 2. Run `GET /me` and copy an organization `id`. 3. Use it as `orgId` everywhere else.', '',
        'Requests on this page are real: they change the database this server uses.', '',
        '- Success is `{ "data": … }`. Failure is `{ "error": { "code", "message", "fields"?, "details"? } }`.',
        '- Amounts are strings such as `"125.50"`, never numbers.',
        '- Browsers may only write from the CrewPay site or this page. Other sites get 403.',
      ].join('\n'),
    },
    servers: [{ url: '/api/v1' }],
    tags: Object.entries(TAGS).map(([name, description]) => ({ name, ...(description && { description }) })),
    security: [{ session: [] }],
    paths,
    components: {
      securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE, description: 'Set by `POST /auth/login`. Your browser sends it by itself, so there is nothing to fill in here.' } },
      schemas: { ...schemasOf('input'), ...schemasOf('output') },
    },
  };
}
