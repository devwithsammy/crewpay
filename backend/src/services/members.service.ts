import { z } from 'zod';
import { ROLES } from '@crewpay/shared/constants';
import { can } from '@crewpay/shared/permissions';
import { Invitation, Organization, User } from '../db/models';
import { AppError, badRequest, conflict, forbidden, isDuplicateKey, notFound } from '../http/errors';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Actor, type Ctx } from './context';
import { randomToken, sha256 } from './crypto';
import { email, objectId } from './validation';

const INVITE_DAYS = 7;

export const inviteInput = z.object({
  email: z.union([z.literal(''), email]).nullish().transform((value) => value || undefined),
  role: z.enum(ROLES),
  employeeId: objectId.nullish().transform((value) => value || undefined),
});
export const roleInput = z.object({ role: z.enum(ROLES) });

export async function listMembers(ctx: Ctx) {
  assertCan(ctx, 'finance:view');
  const members = await repo.memberships.find(ctx.orgId, {}, { sort: { createdAt: 1 } });
  const users = await User.find({ _id: { $in: members.map((member) => member.userId) } }).select('name email').lean();
  const invitations = can(ctx.role, 'members:manage')
    ? await repo.invitations.find(ctx.orgId, { status: 'pending', expiresAt: { $gt: new Date() } }) : [];
  return {
    members: members.map((member) => {
      const user = users.find((candidate) => candidate._id.equals(member.userId));
      return { userId: String(member.userId), name: user?.name ?? 'Unknown', email: user?.email ?? '', role: member.role, joinedAt: member.createdAt };
    }),
    invitations: invitations.map(({ _id, email: invited, role, expiresAt }) => ({ id: String(_id), email: invited, role, expiresAt })),
  };
}

/** Returns the raw token once; only its hash is stored. */
export async function invite(ctx: Ctx, input: z.infer<typeof inviteInput>) {
  assertCan(ctx, 'members:manage');
  if (input.role !== 'member' && !can(ctx.role, 'roles:assign')) {
    throw forbidden('Only an owner can invite someone with elevated access.');
  }
  if (input.employeeId) {
    const employee = await repo.employees.findById(ctx.orgId, input.employeeId);
    if (!employee) throw notFound('Employee');
    if (employee.userId) throw conflict('This person already has an account here.');
    input.email = employee.email;
  }
  if (input.email) {
    const user = await User.findOne({ email: input.email }).lean();
    if (user && await repo.memberships.findOne(ctx.orgId, { userId: user._id })) throw conflict('This person is already a member.');
    // A new invitation replaces the old link.
    await repo.invitations.updateMany(ctx.orgId, { email: input.email, status: 'pending' }, { status: 'revoked' });
  }
  const token = randomToken();
  try {
    const invitation = await repo.invitations.create(ctx.orgId, {
      ...input, tokenHash: sha256(token), invitedBy: ctx.actor.id, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
    });
    await recordAudit(ctx, {
      action: 'member.invited', resourceType: 'member', resourceId: invitation._id,
      summary: `Invited ${input.email ?? 'someone by link'} as ${input.role}`,
    });
    return { id: String(invitation._id), path: `/invite/${token}`, email: input.email, role: input.role, expiresAt: invitation.expiresAt };
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict('An invitation for this person was just created.');
    throw error;
  }
}

export async function revokeInvitation(ctx: Ctx, id: string) {
  assertCan(ctx, 'members:manage');
  const invitation = await repo.invitations.update(ctx.orgId, { _id: id, status: 'pending' }, { status: 'revoked' });
  if (!invitation) throw notFound('Invitation');
  await recordAudit(ctx, { action: 'member.invitation_revoked', resourceType: 'member', resourceId: id, summary: `Revoked the invitation for ${invitation.email ?? 'a link'}` });
}

const findInvitation = async (token: string) => {
  const invitation = await Invitation.findOne({ tokenHash: sha256(token), status: 'pending', expiresAt: { $gt: new Date() } }).lean();
  if (!invitation) throw new AppError(404, 'invitation_invalid', 'This invitation has expired or was already used. Ask for a new link.');
  return invitation;
};

export async function previewInvitation(token: string) {
  const invitation = await findInvitation(token);
  const org = await Organization.findById(invitation.organizationId).lean();
  return { organizationName: org?.name ?? '', role: invitation.role, email: invitation.email };
}

export async function acceptInvitation(actor: Actor, token: string) {
  const invitation = await findInvitation(token);
  const orgId = String(invitation.organizationId);
  if (invitation.email && invitation.email !== actor.email) {
    throw forbidden(`This invitation is for ${invitation.email}. Sign in with that email to accept it.`);
  }
  if (await repo.memberships.findOne(orgId, { userId: actor.id })) throw conflict('You are already a member of this organization.');
  const claimed = await repo.invitations.update(orgId, { _id: invitation._id, status: 'pending' }, { status: 'accepted', acceptedBy: actor.id });
  if (!claimed) throw conflict('This invitation was already used.');
  await repo.memberships.create(orgId, { userId: actor.id, role: invitation.role });
  // Only an emailed invitation proves who this is, so only that links a payroll record.
  if (invitation.email) {
    await repo.employees.update(orgId, { email: actor.email, userId: { $exists: false } }, { userId: actor.id });
  }
  await recordAudit({ orgId, actor, origin: 'web' }, {
    action: 'member.joined', resourceType: 'member', resourceId: actor.id, summary: `${actor.name} joined as ${invitation.role}`,
  });
  return { organizationId: orgId };
}

async function assertNotLastOwner(ctx: Ctx) {
  if (await repo.memberships.count(ctx.orgId, { role: 'owner' }) <= 1) throw badRequest('An organization needs at least one owner.');
}

export async function changeRole(ctx: Ctx, userId: string, { role }: z.infer<typeof roleInput>) {
  assertCan(ctx, 'roles:assign');
  const member = await repo.memberships.findOne(ctx.orgId, { userId });
  if (!member) throw notFound('Member');
  if (member.role === 'owner' && role !== 'owner') await assertNotLastOwner(ctx);
  await repo.memberships.update(ctx.orgId, { userId }, { role });
  const user = await User.findById(userId).lean();
  await recordAudit(ctx, {
    action: 'member.role_changed', resourceType: 'member', resourceId: userId,
    summary: `Changed ${user?.name} from ${member.role} to ${role}`, metadata: { from: member.role, to: role },
  });
}

export async function removeMember(ctx: Ctx, userId: string) {
  assertCan(ctx, 'members:manage');
  const member = await repo.memberships.findOne(ctx.orgId, { userId });
  if (!member) throw notFound('Member');
  if (member.role !== 'member' && !can(ctx.role, 'roles:assign')) throw forbidden('Only an owner can remove this person.');
  if (member.role === 'owner') await assertNotLastOwner(ctx);
  await repo.memberships.remove(ctx.orgId, { userId });
  await repo.employees.updateMany(ctx.orgId, { userId }, { $unset: { userId: 1 } });
  const user = await User.findById(userId).lean();
  await recordAudit(ctx, { action: 'member.removed', resourceType: 'member', resourceId: userId, summary: `Removed ${user?.name} from the organization` });
}
