import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { APPROVAL_MODES, type Role } from '@crewpay/shared/constants';
import { canApprove } from '@crewpay/shared/permissions';
import { Membership, Organization, type OrganizationRow } from '../db/models';
import { badRequest, notFound } from '../http/errors';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Actor, type Ctx } from './context';
import { text } from './validation';

export const createOrgInput = z.object({ name: text(120) });
export const updateOrgInput = z.object({
  name: text(120).optional(),
  approvalPolicy: z.object({ mode: z.enum(APPROVAL_MODES), allowOwnerSelfApproval: z.boolean() }).optional(),
});

export const orgDto = (org: OrganizationRow, role: Role) => ({
  id: String(org._id), name: org.name, isDemo: org.isDemo, approvalPolicy: org.approvalPolicy, role,
});

/** Resolves membership. A stranger gets the same answer as for an organization that does not exist. */
export async function loadContext(actor: Actor, orgId: string): Promise<Ctx> {
  if (!isValidObjectId(orgId)) throw notFound('Organization');
  const [org, membership] = await Promise.all([
    Organization.findById(orgId).lean() as Promise<OrganizationRow | null>,
    repo.memberships.findOne(orgId, { userId: actor.id }),
  ]);
  if (!org || !membership) throw notFound('Organization');
  return { actor, org, orgId: String(org._id), role: membership.role, origin: 'web' };
}

export async function listOrganizations(actor: Actor) {
  const mine = await Membership.find({ userId: actor.id }).sort({ createdAt: 1 }).lean();
  const orgs = await Organization.find({ _id: { $in: mine.map((row) => row.organizationId) } }).lean() as OrganizationRow[];
  return mine.flatMap((row) => {
    const org = orgs.find((candidate) => candidate._id.equals(row.organizationId));
    return org ? [orgDto(org, row.role)] : [];
  });
}

export async function createOrganization(actor: Actor, input: z.infer<typeof createOrgInput>) {
  const org = (await Organization.create({ ...input, createdBy: actor.id })).toObject() as OrganizationRow;
  const orgId = String(org._id);
  await repo.memberships.create(orgId, { userId: actor.id, role: 'owner' });
  await recordAudit({ orgId, actor, origin: 'web' }, {
    action: 'organization.created', resourceType: 'organization', resourceId: orgId, summary: `Created ${org.name}`,
  });
  return orgDto(org, 'owner');
}

export async function updateOrganization(ctx: Ctx, input: z.infer<typeof updateOrgInput>) {
  assertCan(ctx, 'org:manage');
  if (input.approvalPolicy) {
    const { mode } = input.approvalPolicy;
    const members = await repo.memberships.find(ctx.orgId);
    if (mode === 'two' && members.filter((member) => canApprove(member.role, mode)).length < 2) {
      throw badRequest('Two approvals need at least two owners or approvers. Invite an approver first.');
    }
    if (mode === 'admin_and_owner' && !members.some((member) => member.role === 'admin')) {
      throw badRequest('This policy needs at least one admin. Invite an admin first.');
    }
  }
  const org = await Organization.findByIdAndUpdate(ctx.orgId, input, { returnDocument: 'after', runValidators: true }).lean() as OrganizationRow;
  await recordAudit(ctx, {
    action: 'organization.updated', resourceType: 'organization', resourceId: ctx.orgId,
    summary: input.approvalPolicy ? 'Changed the approval policy' : 'Updated organization details', metadata: input,
  });
  return orgDto(org, ctx.role);
}
