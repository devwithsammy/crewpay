export const ROLES = ['owner', 'admin', 'approver', 'member'] as const;
export type Role = (typeof ROLES)[number];

export const CURRENCIES = ['USDC', 'XLM'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const FREQUENCIES = ['monthly', 'weekly', 'one_time'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const EMPLOYMENT_TYPES = ['employee', 'contractor'] as const;

export const PAYMENT_STATUSES = [
  'draft', 'pending_approval', 'approved', 'processing', 'completed', 'partially_completed', 'failed', 'rejected',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const INVOICE_STATUSES = ['draft', 'pending_approval', 'approved', 'paid', 'rejected'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const APPROVAL_MODES = ['single', 'two', 'owner', 'admin_and_owner'] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

export const PAYROLL_CATEGORY = 'Payroll';
export const CATEGORIES = [
  PAYROLL_CATEGORY, 'Contractors', 'Bonuses', 'Software', 'Infrastructure', 'Marketing', 'Operations', 'Professional services', 'Travel', 'Other',
] as const;

export const PAYMENT_TYPES = ['payroll', 'invoice', 'individual'] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];

/** Stellar rejects transactions with more operations than this. */
export const MAX_OPS_PER_TX = 100;
export const MAX_BATCH_LINES = 500;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const UPLOAD_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] as const;
