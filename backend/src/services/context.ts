import type { Role } from '@crewpay/shared/constants';
import { can, type Permission } from '@crewpay/shared/permissions';
import type { OrganizationRow } from '../db/models';
import { forbidden } from '../http/errors';

export interface Actor { id: string; name: string; email: string }

/** Who is acting, in which organization, and through what. Every service call needs one. */
export interface Ctx {
  actor: Actor;
  org: OrganizationRow;
  orgId: string;
  role: Role;
  origin: 'web' | 'agent';
}

export function assertCan(ctx: Ctx, permission: Permission) {
  if (!can(ctx.role, permission)) throw forbidden();
}
