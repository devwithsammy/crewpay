import type { ApprovalMode, Role } from './constants';

/** The single source of truth for access. Services enforce it; the UI only uses it to hide things. */
export const PERMISSIONS = {
  'org:manage': ['owner'],
  'wallets:manage': ['owner'],
  'roles:assign': ['owner'],
  'members:manage': ['owner', 'admin'],
  'employees:manage': ['owner', 'admin'],
  'vendors:manage': ['owner', 'admin'],
  'invoices:manage': ['owner', 'admin'],
  'expenses:manage': ['owner', 'admin'],
  'payments:create': ['owner', 'admin'],
  'payments:execute': ['owner', 'approver'],
  'finance:view': ['owner', 'admin', 'approver'],
  'audit:view': ['owner', 'admin', 'approver'],
  'self:view': ['owner', 'admin', 'approver', 'member'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export const can = (role: Role, permission: Permission) =>
  (PERMISSIONS[permission] as readonly Role[]).includes(role);

const APPROVER_ROLES: Record<ApprovalMode, readonly Role[]> = {
  single: ['owner', 'approver'],
  two: ['owner', 'approver'],
  owner: ['owner'],
  admin_and_owner: ['admin', 'owner'],
};

export const canApprove = (role: Role, mode: ApprovalMode) => APPROVER_ROLES[mode].includes(role);

export const APPROVAL_LABELS: Record<ApprovalMode, string> = {
  single: 'One approval',
  two: 'Two approvals',
  owner: 'Owner approval',
  admin_and_owner: 'Admin plus owner approval',
};

/** What is still missing before a request counts as approved. Empty means the policy is met. */
export function outstandingApprovals(mode: ApprovalMode, approvedBy: Role[]): string[] {
  const eligible = approvedBy.filter((role) => canApprove(role, mode));
  switch (mode) {
    case 'single':
      return eligible.length ? [] : ['one owner or approver'];
    case 'two':
      return Array.from({ length: Math.max(0, 2 - eligible.length) }, () => 'an owner or approver');
    case 'owner':
      return eligible.length ? [] : ['the owner'];
    case 'admin_and_owner':
      return (['admin', 'owner'] as const).filter((role) => !eligible.includes(role)).map((role) => `an ${role}`);
  }
}
