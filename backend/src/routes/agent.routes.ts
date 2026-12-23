import { Router } from 'express';
import * as agent from '../agent/agent.service';
import { AppError } from '../http/errors';
import { body, reply } from '../http/reply';
import { rateLimit } from '../services/auth.service';

/** Mounted at /organizations/:orgId/agent/conversations. */
export const agentRoutes = Router();

agentRoutes.get('/', reply(({ ctx }) => agent.listConversations(ctx)));
agentRoutes.post('/', reply(({ ctx }) => agent.createConversation(ctx)));
agentRoutes.get('/:id', reply(({ ctx, params }) => agent.getConversation(ctx, params.id)));
agentRoutes.delete('/:id', reply(({ ctx, params }) => agent.deleteConversation(ctx, params.id)));

/** Streams newline-delimited JSON events while the agent works. */
agentRoutes.post('/:id/messages', reply(async (req, res) => {
  const input = body(req, agent.messageInput);
  await rateLimit(`agent:${req.actor.id}`, 120, 3600);
  await agent.getConversation(req.ctx, req.params.id);

  // no-transform stops proxies from compressing the stream, which would hold events back.
  res.set({ 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
  res.flushHeaders();
  const emit = (event: agent.AgentEvent) => {
    // The person may close the page. The turn still finishes, so the saved history stays consistent.
    if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`);
  };
  try {
    await agent.runTurn(req.ctx, req.params.id, input, emit);
    emit({ type: 'done' });
  } catch (error) {
    if (!(error instanceof AppError)) console.error('Agent turn failed', error);
    emit({ type: 'error', message: error instanceof AppError ? error.message : 'Something went wrong. Please try again.' });
  }
  res.end();
}));
