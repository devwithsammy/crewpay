import { body, open, org, query, sessionCookie, user, type Routes } from '../http/router';
import { env } from '../config/env';
import mongoose from 'mongoose';
import { agentStatus } from '../agent/agent.service';
import { network } from '../integrations/stellar/network';
import * as auth from '../services/auth.service';
import * as audit from '../services/audit.service';
import * as members from '../services/members.service';
import * as orgs from '../services/organizations.service';

const withSession = (session: { user: object; token: string }) =>
  Response.json({ data: { user: session.user } }, { headers: { 'set-cookie': sessionCookie(session.token), 'cache-control': 'no-store' } });

export const identityRoutes: Routes = {
  'GET /health': open(() => ({ status: mongoose.connection.readyState === 1 ? 'ok' : 'degraded', network: network().id, ai: agentStatus().demo ? 'demo' : 'openrouter' })),

  'POST /auth/register': open(async (request) => {
    await auth.rateLimit(`register:${request.ip}`, 20, 3600);
    return withSession(await auth.register(await body(request, auth.registerInput)));
  }),
  'POST /auth/login': open(async (request) => {
    const input = await body(request, auth.loginInput);
    await auth.rateLimit(`login:${request.ip}`, 50, 900);
    await auth.rateLimit(`login:${input.email}`, 10, 900);
    return withSession(await auth.login(input));
  }),
  'POST /auth/logout': open(() => new Response(JSON.stringify({ data: null }), { headers: { 'content-type': 'application/json', 'set-cookie': sessionCookie(null) } })),
  'POST /auth/logout-everywhere': user(async ({ actor }) => {
    await auth.logoutEverywhere(actor);
    return new Response(JSON.stringify({ data: null }), { headers: { 'content-type': 'application/json', 'set-cookie': sessionCookie(null) } });
  }),
  'GET /me': user(async ({ actor }) => ({ user: actor, organizations: await orgs.listOrganizations(actor), agent: agentStatus(), network: { id: network().id, label: network().label } })),
  'PATCH /me': user(async (request) => auth.updateProfile(request.actor, await body(request, auth.profileInput))),

  'GET /invitations/:token': open(({ params }) => members.previewInvitation(params.token)),
  'POST /invitations/:token/accept': user(({ actor, params }) => members.acceptInvitation(actor, params.token)),

  'POST /organizations': user(async (request) => orgs.createOrganization(request.actor, await body(request, orgs.createOrgInput))),
  'PATCH /organizations/:orgId': org(async (request) => orgs.updateOrganization(request.ctx, await body(request, orgs.updateOrgInput))),
  'GET /organizations/:orgId/members': org(({ ctx }) => members.listMembers(ctx)),
  'PATCH /organizations/:orgId/members/:userId': org(async (request) => members.changeRole(request.ctx, request.params.userId, await body(request, members.roleInput))),
  'DELETE /organizations/:orgId/members/:userId': org(({ ctx, params }) => members.removeMember(ctx, params.userId)),
  'POST /organizations/:orgId/invitations': org(async (request) => {
    const invitation = await members.invite(request.ctx, await body(request, members.inviteInput));
    return { ...invitation, url: `${env().APP_URL?.replace(/\/$/, '') ?? request.url.origin}${invitation.path}` };
  }),
  'DELETE /organizations/:orgId/invitations/:id': org(({ ctx, params }) => members.revokeInvitation(ctx, params.id)),
  'GET /organizations/:orgId/audit-logs': org((request) => audit.listAudit(request.ctx, query(request, audit.auditQuery))),
};
