import type { RequestHandler } from 'express';
import { readSession } from '../http/session';
import { authenticate } from '../services/auth.service';
import type { Actor, Ctx } from '../services/context';
import { loadContext } from '../services/organizations.service';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** The signed-in person. Set by requireUser. */
      actor: Actor;
      /** The caller's organization and role. Set by requireMember. */
      ctx: Ctx;
    }
  }
}

export const requireUser: RequestHandler = async (req, _res, next) => {
  req.actor = await authenticate(readSession(req));
  next();
};

/** Runs after requireUser, on a path with :orgId. */
export const requireMember: RequestHandler<{ orgId: string }> = async (req, _res, next) => {
  req.ctx = await loadContext(req.actor, req.params.orgId);
  next();
};
