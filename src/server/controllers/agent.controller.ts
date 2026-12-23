import * as agent from '../agent/agent.service';
import { AppError } from '../http/errors';
import { body, org, type Routes } from '../http/router';
import { rateLimit } from '../services/auth.service';

const base = '/organizations/:orgId/agent/conversations' as const;

export const agentRoutes: Routes = {
  [`GET ${base}`]: org(({ ctx }) => agent.listConversations(ctx)),
  [`POST ${base}`]: org(({ ctx }) => agent.createConversation(ctx)),
  [`GET ${base}/:id`]: org(({ ctx, params }) => agent.getConversation(ctx, params.id)),
  [`DELETE ${base}/:id`]: org(({ ctx, params }) => agent.deleteConversation(ctx, params.id)),
  /** Streams newline-delimited JSON events while the agent works. */
  [`POST ${base}/:id/messages`]: org(async (request) => {
    const input = await body(request, agent.messageInput);
    await rateLimit(`agent:${request.actor.id}`, 120, 3600);
    await agent.getConversation(request.ctx, request.params.id);
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        let open = true;
        const emit = (event: agent.AgentEvent) => {
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            // The person closed the page. Finish the turn anyway so the saved history stays consistent.
            open = false;
          }
        };
        try {
          await agent.runTurn(request.ctx, request.params.id, input, emit);
          emit({ type: 'done' });
        } catch (error) {
          if (!(error instanceof AppError)) console.error('Agent turn failed', error);
          emit({ type: 'error', message: error instanceof AppError ? error.message : 'Something went wrong. Please try again.' });
        }
        if (open) controller.close();
      },
    });
    return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
  }),
};
