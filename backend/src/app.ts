import express, { type RequestHandler, Router } from 'express';
import { connectDb } from './db/connection';
import { requireMember, requireUser } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/errors';
import { sameOrigin, securityHeaders } from './middleware/security';
import { agentRoutes } from './routes/agent.routes';
import { docsRoutes } from './routes/docs.routes';
import { financeRoutes, publicRoutes } from './routes/finance.routes';
import { identityRoutes, organizationRoutes } from './routes/identity.routes';

const database: RequestHandler = async (_req, _res, next) => {
  await connectDb();
  next();
};

/** The whole REST API, without a port, so tests can start it wherever they like. */
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  // Plain strings only: no nested objects or arrays from the address bar.
  app.set('query parser', (text: string) => Object.fromEntries(new URLSearchParams(text)));

  app.use(securityHeaders, sameOrigin);
  // Before the database, so the documentation opens even when MongoDB is down.
  app.use(docsRoutes);
  app.use(express.json({ limit: '1mb', strict: false, type: (req) => !req.headers['content-type']?.startsWith('multipart/') }));
  app.use(database);

  const organization = Router();
  organization.use(organizationRoutes, financeRoutes);
  organization.use('/agent/conversations', agentRoutes);

  const api = Router();
  api.use(identityRoutes);
  api.use('/public', publicRoutes);
  api.use('/organizations/:orgId', requireUser, requireMember, organization);

  app.use('/api/v1', api);
  app.use(notFoundHandler, errorHandler);
  return app;
}
