import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import {
  APPROVAL_MODES, CURRENCIES, EMPLOYMENT_TYPES, FREQUENCIES, INVOICE_STATUSES, PAYMENT_STATUSES, PAYMENT_TYPES, ROLES,
} from '@crewpay/shared/constants';
import { isValidAmount } from '@crewpay/shared/money';

const ObjectId = Schema.Types.ObjectId;
const required = true;
const orgRef = { type: ObjectId, ref: 'Organization', required, immutable: true } as const;
const amount = { type: String, required, validate: { validator: isValidAmount, message: 'Invalid amount' } } as const;
const currency = { type: String, enum: CURRENCIES, required } as const;
const origin = { type: String, enum: ['web', 'agent'] as const, default: 'web' as const, required };

function define<S extends Schema>(name: string, schema: S) {
  return (mongoose.models[name] ?? mongoose.model(name, schema)) as Model<InferSchemaType<S>>;
}
const options = { timestamps: true, minimize: false } as const;

/* ---------- Identity ---------- */

const policySchema = new Schema({
  mode: { type: String, enum: APPROVAL_MODES, default: 'single', required },
  allowOwnerSelfApproval: { type: Boolean, default: true, required },
}, { _id: false });

const userSchema = new Schema({
  name: { type: String, required, trim: true },
  email: { type: String, required, lowercase: true, trim: true, unique: true },
  passwordHash: { type: String, required },
  tokenVersion: { type: Number, default: 0, required },
}, options);
export const User = define('User', userSchema);

const organizationSchema = new Schema({
  name: { type: String, required, trim: true },
  isDemo: { type: Boolean, default: false, required },
  approvalPolicy: { type: policySchema, required, default: () => ({}) },
  createdBy: { type: ObjectId, required },
}, options);
export const Organization = define('Organization', organizationSchema);

const membershipSchema = new Schema({
  organizationId: orgRef,
  userId: { type: ObjectId, ref: 'User', required },
  role: { type: String, enum: ROLES, required },
}, options);
membershipSchema.index({ organizationId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1 });
export const Membership = define('OrganizationMembership', membershipSchema);

const invitationSchema = new Schema({
  organizationId: orgRef,
  email: { type: String, lowercase: true, trim: true },
  role: { type: String, enum: ROLES, required },
  employeeId: { type: ObjectId },
  tokenHash: { type: String, required, unique: true },
  status: { type: String, enum: ['pending', 'accepted', 'revoked'], default: 'pending', required },
  expiresAt: { type: Date, required },
  invitedBy: { type: ObjectId, required },
  acceptedBy: { type: ObjectId },
}, options);
invitationSchema.index(
  { organizationId: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: 'pending', email: { $type: 'string' } } },
);
export const Invitation = define('Invitation', invitationSchema);

/* ---------- People and wallets ---------- */

const employeeSchema = new Schema({
  organizationId: orgRef,
  fullName: { type: String, required, trim: true },
  email: { type: String, required, lowercase: true, trim: true },
  jobTitle: { type: String, required, trim: true },
  employmentType: { type: String, enum: EMPLOYMENT_TYPES, required },
  department: { type: String, trim: true },
  walletAddress: { type: String },
  walletVerifiedAt: { type: Date },
  amount,
  currency,
  frequency: { type: String, enum: FREQUENCIES, required },
  status: { type: String, enum: ['active', 'inactive'], default: 'active', required },
  paymentDescription: { type: String },
  notes: { type: String },
  userId: { type: ObjectId },
}, options);
employeeSchema.index({ organizationId: 1, email: 1 }, { unique: true });
employeeSchema.index({ organizationId: 1, userId: 1 });
export const Employee = define('Employee', employeeSchema);

const vendorSchema = new Schema({
  organizationId: orgRef,
  name: { type: String, required, trim: true },
  email: { type: String, lowercase: true, trim: true },
  category: { type: String, required },
  walletAddress: { type: String },
  notes: { type: String },
  status: { type: String, enum: ['active', 'inactive'], default: 'active', required },
}, options);
vendorSchema.index({ organizationId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
export const Vendor = define('Vendor', vendorSchema);

const walletSchema = new Schema({
  organizationId: orgRef,
  address: { type: String, required },
  network: { type: String, required },
  label: { type: String, required },
  provider: { type: String, enum: ['freighter', 'albedo', 'manual'], required },
  isPrimary: { type: Boolean, default: false, required },
  connectedBy: { type: ObjectId, required },
}, options);
walletSchema.index({ organizationId: 1, network: 1, address: 1 }, { unique: true });
export const Wallet = define('Wallet', walletSchema);

const walletChallengeSchema = new Schema({
  hash: { type: String, required, unique: true },
  address: { type: String, required },
  userId: { type: ObjectId, required },
  organizationId: orgRef,
  expiresAt: { type: Date, required, expires: 0 },
}, options);
export const WalletChallenge = define('WalletChallenge', walletChallengeSchema);

/* ---------- Bills and payroll ---------- */

const attachmentSchema = new Schema({
  organizationId: orgRef,
  filename: { type: String, required },
  mimeType: { type: String, required },
  size: { type: Number, required },
  data: { type: Buffer, required },
  uploadedBy: { type: ObjectId, required },
}, options);
attachmentSchema.index({ organizationId: 1 });
export const Attachment = define('Attachment', attachmentSchema);

const invoiceSchema = new Schema({
  organizationId: orgRef,
  vendorId: { type: ObjectId, required },
  invoiceNumber: { type: String, required, trim: true },
  amount,
  currency,
  issueDate: { type: Date },
  dueDate: { type: Date, required },
  description: { type: String },
  category: { type: String, required },
  status: { type: String, enum: INVOICE_STATUSES, default: 'draft', required },
  attachmentId: { type: ObjectId },
  paymentRequestId: { type: ObjectId },
  paidAt: { type: Date },
  createdBy: { type: ObjectId, required },
  origin,
}, options);
invoiceSchema.index({ organizationId: 1, vendorId: 1, invoiceNumber: 1 }, { unique: true });
invoiceSchema.index({ organizationId: 1, status: 1, dueDate: 1 });
export const Invoice = define('Invoice', invoiceSchema);

const payrollSchema = new Schema({
  organizationId: orgRef,
  title: { type: String, required },
  kind: { type: String, enum: ['regular', 'bonus'], required },
  frequency: { type: String, enum: FREQUENCIES, required },
  period: { type: String, required },
  currency,
  status: { type: String, enum: PAYMENT_STATUSES, default: 'draft', required },
  paymentRequestId: { type: ObjectId },
  executedAt: { type: Date },
  createdBy: { type: ObjectId, required },
  origin,
}, options);
payrollSchema.index({ organizationId: 1, createdAt: -1 });
export const Payroll = define('Payroll', payrollSchema);

const payrollItemSchema = new Schema({
  organizationId: orgRef,
  payrollId: { type: ObjectId, required },
  employeeId: { type: ObjectId, required },
  fullName: { type: String, required },
  jobTitle: { type: String, required },
  walletAddress: { type: String, required },
  base: amount,
  bonus: amount,
  deduction: amount,
  net: amount,
  note: { type: String },
  /** employee + period + kind while the payroll is live; unset if it is rejected or discarded. */
  activeKey: { type: String },
}, options);
payrollItemSchema.index({ payrollId: 1, employeeId: 1 }, { unique: true });
payrollItemSchema.index(
  { organizationId: 1, activeKey: 1 },
  { unique: true, partialFilterExpression: { activeKey: { $type: 'string' } } },
);
export const PayrollItem = define('PayrollItem', payrollItemSchema);

/* ---------- Payments ---------- */

const paymentLineSchema = new Schema({
  payeeType: { type: String, enum: ['employee', 'vendor'], required },
  payeeId: { type: ObjectId, required },
  payeeName: { type: String, required },
  address: { type: String, required },
  amount,
  description: { type: String, required },
  status: { type: String, enum: ['unpaid', 'processing', 'paid', 'failed'], default: 'unpaid', required },
  failureReason: { type: String },
  transactionId: { type: ObjectId },
});

const paymentRequestSchema = new Schema({
  organizationId: orgRef,
  reference: { type: String, required },
  type: { type: String, enum: PAYMENT_TYPES, required },
  title: { type: String, required },
  purpose: { type: String, required },
  category: { type: String, required },
  status: { type: String, enum: PAYMENT_STATUSES, required },
  currency,
  network: { type: String, required },
  assetIssuer: { type: String },
  lines: { type: [paymentLineSchema], required },
  total: amount,
  /** Copied when submitted, so later settings changes cannot loosen a request in flight. */
  policy: { type: policySchema, required },
  payrollId: { type: ObjectId },
  invoiceId: { type: ObjectId },
  initiatedBy: { type: ObjectId, required },
  origin,
  submittedAt: { type: Date },
  approvedAt: { type: Date },
  completedAt: { type: Date },
  rejectionReason: { type: String },
  idempotencyKey: { type: String },
  /** The payroll or invoice being settled; held for as long as this request could still pay it. */
  activeKey: { type: String },
  lockedUntil: { type: Date },
}, options);
paymentRequestSchema.index({ organizationId: 1, reference: 1 }, { unique: true });
paymentRequestSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
paymentRequestSchema.index({ organizationId: 1, 'lines.payeeId': 1 });
paymentRequestSchema.index(
  { organizationId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
paymentRequestSchema.index(
  { organizationId: 1, activeKey: 1 },
  { unique: true, partialFilterExpression: { activeKey: { $type: 'string' } } },
);
export const PaymentRequest = define('PaymentRequest', paymentRequestSchema);

const approvalSchema = new Schema({
  organizationId: orgRef,
  paymentRequestId: { type: ObjectId, required },
  userId: { type: ObjectId, required },
  userName: { type: String, required },
  role: { type: String, enum: ROLES, required },
  decision: { type: String, enum: ['approved', 'rejected'], required },
  note: { type: String },
  /** Digest of the recipients and amounts this person saw. */
  contentHash: { type: String, required },
}, options);
approvalSchema.index({ paymentRequestId: 1, userId: 1, decision: 1 }, { unique: true });
export const Approval = define('Approval', approvalSchema);

const transactionSchema = new Schema({
  organizationId: orgRef,
  paymentRequestId: { type: ObjectId, required },
  network: { type: String, required },
  sourceAddress: { type: String, required },
  sequence: { type: String, required },
  hash: { type: String, required },
  unsignedXdr: { type: String, required },
  signedXdr: { type: String },
  memo: { type: String, required },
  validUntil: { type: Date, required },
  currency,
  total: amount,
  operations: [{
    _id: false,
    lineId: { type: ObjectId, required },
    payeeName: { type: String, required },
    destination: { type: String, required },
    amount,
  }],
  maxFee: amount,
  feeCharged: { type: String },
  ledger: { type: Number },
  status: {
    type: String, enum: ['awaiting_signature', 'submitting', 'submitted', 'confirmed', 'failed', 'expired'], required,
  },
  failureCode: { type: String },
  failureMessage: { type: String },
  submittedAt: { type: Date },
  confirmedAt: { type: Date },
  finalizedAt: { type: Date },
  preparedBy: { type: ObjectId, required },
  submittedBy: { type: ObjectId },
}, options);
transactionSchema.index({ network: 1, hash: 1 }, { unique: true });
transactionSchema.index({ organizationId: 1, createdAt: -1 });
transactionSchema.index({ paymentRequestId: 1 });
export const Transaction = define('Transaction', transactionSchema);

const receiptSchema = new Schema({
  organizationId: orgRef,
  number: { type: String, required, unique: true },
  kind: { type: String, enum: ['remuneration', 'invoice', 'payment'], required },
  paymentRequestId: { type: ObjectId, required },
  transactionId: { type: ObjectId, required },
  lineId: { type: ObjectId, required },
  payeeId: { type: ObjectId, required },
  organizationName: { type: String, required },
  description: { type: String, required },
  requestReference: { type: String, required },
  invoiceNumber: { type: String },
  senderAddress: { type: String, required },
  recipientName: { type: String, required },
  recipientAddress: { type: String, required },
  amount,
  currency,
  assetIssuer: { type: String },
  network: { type: String, required },
  networkFee: { type: String, required },
  paymentsInTransaction: { type: Number, required },
  hash: { type: String, required },
  ledger: { type: Number, required },
  confirmedAt: { type: Date, required },
  shareToken: { type: String },
}, options);
receiptSchema.index({ transactionId: 1, lineId: 1 }, { unique: true });
receiptSchema.index({ organizationId: 1, createdAt: -1 });
receiptSchema.index({ shareToken: 1 }, { unique: true, partialFilterExpression: { shareToken: { $type: 'string' } } });
export const Receipt = define('Receipt', receiptSchema);

const expenseSchema = new Schema({
  organizationId: orgRef,
  /** onchain: written only after Stellar confirms. manual: entered by a person. sample: demo history. */
  source: { type: String, enum: ['onchain', 'manual', 'sample'], required },
  type: { type: String, enum: [...PAYMENT_TYPES, 'other'], required },
  category: { type: String, required },
  description: { type: String, required },
  payeeName: { type: String },
  employeeId: { type: ObjectId },
  vendorId: { type: ObjectId },
  amount,
  currency,
  date: { type: Date, required },
  transactionId: { type: ObjectId },
  lineId: { type: ObjectId },
  paymentRequestId: { type: ObjectId },
  createdBy: { type: ObjectId },
}, options);
expenseSchema.index({ organizationId: 1, date: -1 });
expenseSchema.index(
  { transactionId: 1, lineId: 1 },
  { unique: true, partialFilterExpression: { source: 'onchain' } },
);
export const Expense = define('Expense', expenseSchema);

/* ---------- Audit, agent, limits ---------- */

const auditLogSchema = new Schema({
  organizationId: orgRef,
  actorId: { type: ObjectId, required, immutable: true },
  actorName: { type: String, required, immutable: true },
  origin: { ...origin, immutable: true },
  action: { type: String, required, immutable: true },
  resourceType: { type: String, required, immutable: true },
  resourceId: { type: String, immutable: true },
  summary: { type: String, required, immutable: true },
  metadata: { type: Schema.Types.Mixed, default: {}, immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false }, minimize: false });
auditLogSchema.index({ organizationId: 1, createdAt: -1 });
const refuse = () => {
  throw new Error('Audit records are append-only.');
};
auditLogSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete'], refuse);
auditLogSchema.pre('save', function () {
  if (!this.isNew) refuse();
});
export const AuditLog = define('AuditLog', auditLogSchema);

const conversationSchema = new Schema({
  organizationId: orgRef,
  userId: { type: ObjectId, required },
  title: { type: String, required },
  /** Frozen on creation: the model's earlier reasoning is only valid against the same prompt and tools. */
  system: { type: String, required },
  toolsJson: { type: String, required },
  busyUntil: { type: Date },
}, options);
conversationSchema.index({ organizationId: 1, userId: 1, updatedAt: -1 });
export const AgentConversation = define('AgentConversation', conversationSchema);

const agentMessageSchema = new Schema({
  organizationId: orgRef,
  conversationId: { type: ObjectId, required },
  seq: { type: Number, required },
  role: { type: String, enum: ['user', 'assistant'], required },
  /** Exact content blocks exchanged with the model, as JSON, so replays are byte-identical. */
  apiContent: { type: String, required },
  /** What the person sees. Tool traffic has no text and is hidden in the UI. */
  text: { type: String, default: '' },
  attachmentName: { type: String },
  cards: [{ _id: false, type: { type: String, required }, id: { type: String, required } }],
  toolNames: [String],
}, options);
agentMessageSchema.index({ conversationId: 1, seq: 1 }, { unique: true });
export const AgentMessage = define('AgentMessage', agentMessageSchema);

const rateLimitSchema = new Schema({
  key: { type: String, required, unique: true },
  count: { type: Number, required },
  expiresAt: { type: Date, required, expires: 0 },
});
export const RateLimit = define('RateLimit', rateLimitSchema);

export const ALL_MODELS: Model<never>[] = [
  User, Organization, Membership, Invitation, Employee, Vendor, Wallet, WalletChallenge, Attachment, Invoice, Payroll,
  PayrollItem, PaymentRequest, Approval, Transaction, Receipt, Expense, AuditLog, AgentConversation, AgentMessage, RateLimit,
] as unknown as Model<never>[];

type Row<S> = InferSchemaType<S> & { _id: Types.ObjectId };
export type UserRow = Row<typeof userSchema>;
export type OrganizationRow = Row<typeof organizationSchema>;
export type EmployeeRow = Row<typeof employeeSchema>;
export type VendorRow = Row<typeof vendorSchema>;
export type WalletRow = Row<typeof walletSchema>;
export type InvoiceRow = Row<typeof invoiceSchema>;
export type PayrollRow = Row<typeof payrollSchema>;
export type PayrollItemRow = Row<typeof payrollItemSchema>;
export type PaymentRequestRow = Row<typeof paymentRequestSchema>;
export type PaymentLineRow = PaymentRequestRow['lines'][number];
export type TransactionRow = Row<typeof transactionSchema>;
export type ReceiptRow = Row<typeof receiptSchema>;
export type ExpenseRow = Row<typeof expenseSchema>;
export type AgentConversationRow = Row<typeof conversationSchema>;
