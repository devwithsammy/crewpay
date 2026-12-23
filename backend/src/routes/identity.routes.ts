import { Router, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import { agentStatus } from '../agent/agent.service';
import { env } from '../config/env';
import { body, query, reply } from '../http/reply';
import { clearSession, setSession } from '../http/session';
import { network } from '../integrations/stellar/network';
import { requireUser } from '../middleware/auth';
import * as audit from '../services/audit.service';
import * as auth from '../services/auth.service';
import * as members from '../services/members.service';
import * as orgs from '../services/organizations.service';

const clientIp = (req: Pick<Request, 'get' | 'socket'>) => req.get('x-forwarded-for')?.split(',')[0].trim() || req.socket.remoteAddress || 'local';

const withSession = (res: Response, session: { user: object; token: string }) => {
  setSession(res, session.token);
  return { user: session.user };
};

/** Mounted at the root of the API. Routes without requireUser are open to anyone. */
export const identityRoutes = Router();

identityRoutes.get('/health', reply(() => ({ status: mongoose.connection.readyState === 1 ? 'ok' : 'degraded', network: network().id, ai: agentStatus().demo ? 'demo' : 'openrouter' })));

identityRoutes.post('/auth/register', reply(async (req, res) => {
  await auth.rateLimit(`register:${clientIp(req)}`, 20, 3600);
  return withSession(res, await auth.register(body(req, auth.registerInput)));
}));
identityRoutes.post('/auth/login', reply(async (req, res) => {
  const input = body(req, auth.loginInput);
  await auth.rateLimit(`login:${clientIp(req)}`, 50, 900);
  await auth.rateLimit(`login:${input.email}`, 10, 900);
  return withSession(res, await auth.login(input));
}));
identityRoutes.post('/auth/logout', reply((_req, res) => { clearSession(res); }));
identityRoutes.post('/auth/logout-everywhere', requireUser, reply(async ({ actor }, res) => {
  await auth.logoutEverywhere(actor);
  clearSession(res);
}));
identityRoutes.get('/me', requireUser, reply(async ({ actor }) => ({ user: actor, organizations: await orgs.listOrganizations(actor), agent: agentStatus(), network: { id: network().id, label: network().label } })));
identityRoutes.patch('/me', requireUser, reply((req) => auth.updateProfile(req.actor, body(req, auth.profileInput))));

identityRoutes.get('/invitations/:token', reply(({ params }) => members.previewInvitation(params.token)));
identityRoutes.post('/invitations/:token/accept', requireUser, reply(({ actor, params }) => members.acceptInvitation(actor, params.token)));

identityRoutes.post('/organizations', requireUser, reply((req) => orgs.createOrganization(req.actor, body(req, orgs.createOrgInput))));

/** Mounted at /organizations/:orgId, after the caller's membership is loaded. */
export const organizationRoutes = Router();

organizationRoutes.patch('/', reply((req) => orgs.updateOrganization(req.ctx, body(req, orgs.updateOrgInput))));
organizationRoutes.get('/members', reply(({ ctx }) => members.listMembers(ctx)));
organizationRoutes.patch('/members/:userId', reply((req) => members.changeRole(req.ctx, req.params.userId, body(req, members.roleInput))));
organizationRoutes.delete('/members/:userId', reply(({ ctx, params }) => members.removeMember(ctx, params.userId)));
organizationRoutes.post('/invitations', reply(async (req) => {
  const invitation = await members.invite(req.ctx, body(req, members.inviteInput));
  // The link opens the frontend. Its address is where this request came from, already checked by sameOrigin.
  const site = env().APP_URL?.replace(/\/$/, '') ?? req.get('origin') ?? 'http://localhost:3000';
  return { ...invitation, url: `${site}${invitation.path}` };
}));
organizationRoutes.delete('/invitations/:id', reply(({ ctx, params }) => members.revokeInvitation(ctx, params.id)));
organizationRoutes.get('/audit-logs', reply((req) => audit.listAudit(req.ctx, query(req, audit.auditQuery))));
