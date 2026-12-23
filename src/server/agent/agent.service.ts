import { z } from 'zod';
import { conflict, notFound } from '../http/errors';
import { currentModel, documentBlock, isDemoAi, type ApiMessage, type ApiTool, type ModelClient } from '../integrations/ai/client';
import * as repo from '../repositories/scoped';
import { loadAttachment } from '../services/attachments.service';
import { assertCan, type Ctx } from '../services/context';
import { objectId, text } from '../services/validation';
import type { AgentConversationRow } from '../db/models';
import { systemPrompt } from './prompt';
import { runTool, toolsFor, type Card } from './tools';

const MAX_STEPS = 12;
const BUSY_MS = 5 * 60_000;

export const messageInput = z.object({
  text: text(4000),
  attachmentId: objectId.nullish().transform((value) => value || undefined),
});

export type AgentEvent =
  | { type: 'text'; delta: string }
  | { type: 'step' }
  | { type: 'tool'; name: string }
  | { type: 'cards'; cards: Card[] }
  | { type: 'error'; message: string }
  | { type: 'done' };

let replacement: ModelClient | null = null;
/** For tests: replace the provider with a scripted one. */
export const setModelClient = (client: ModelClient | null) => { replacement = client; };

const owned = async (ctx: Ctx, id: string) => {
  assertCan(ctx, 'self:view');
  const conversation = /^[a-f0-9]{24}$/i.test(id) ? await repo.conversations.findOne(ctx.orgId, { _id: id, userId: ctx.actor.id }) : null;
  if (!conversation) throw notFound('Conversation');
  return conversation as AgentConversationRow;
};

export const agentStatus = () => ({ demo: isDemoAi() });

export async function listConversations(ctx: Ctx) {
  assertCan(ctx, 'self:view');
  const rows = await repo.conversations.find(ctx.orgId, { userId: ctx.actor.id }, { sort: { updatedAt: -1 }, limit: 30, select: 'title updatedAt' });
  return rows.map((row) => ({ id: String(row._id), title: row.title, updatedAt: row.updatedAt }));
}

export async function createConversation(ctx: Ctx) {
  assertCan(ctx, 'self:view');
  const row = await repo.conversations.create(ctx.orgId, {
    userId: ctx.actor.id, title: 'New conversation', system: systemPrompt(ctx), toolsJson: JSON.stringify(toolsFor(ctx)),
  });
  return { id: String(row._id), title: row.title };
}

export async function getConversation(ctx: Ctx, id: string) {
  const conversation = await owned(ctx, id);
  const rows = await repo.agentMessages.find(ctx.orgId, { conversationId: id }, { sort: { seq: 1 }, select: '-apiContent' });
  return {
    id, title: conversation.title,
    messages: rows.filter((row) => row.text || row.cards.length || row.toolNames.length).map((row) => ({
      id: String(row._id), role: row.role, text: row.text, attachmentName: row.attachmentName ?? null,
      cards: row.cards.map(({ type, id: cardId }) => ({ type, id: cardId }) as Card), tools: row.toolNames,
    })),
  };
}

export async function deleteConversation(ctx: Ctx, id: string) {
  await owned(ctx, id);
  await repo.agentMessages.remove(ctx.orgId, { conversationId: id });
  await repo.conversations.remove(ctx.orgId, { _id: id });
}

/**
 * One user turn: interpret, call tools, answer. History is append-only and stored byte for byte, because the
 * model's saved reasoning is only accepted back against exactly the conversation that produced it.
 */
export async function runTurn(ctx: Ctx, conversationId: string, input: z.infer<typeof messageInput>, emit: (event: AgentEvent) => void) {
  const conversation = await owned(ctx, conversationId);
  const attachment = input.attachmentId ? await loadAttachment(ctx, input.attachmentId) : null;
  const claimed = await repo.conversations.update(
    ctx.orgId, { _id: conversationId, $or: [{ busyUntil: { $exists: false } }, { busyUntil: { $lt: new Date() } }] }, { busyUntil: new Date(Date.now() + BUSY_MS) },
  );
  if (!claimed) throw conflict('The agent is still working on your last message.');

  try {
    const history = await repo.agentMessages.find(ctx.orgId, { conversationId }, { sort: { seq: 1 }, limit: 5000 });
    let seq = (history.at(-1)?.seq ?? 0) + 1;
    const messages = history.map((row) => ({ role: row.role, content: JSON.parse(row.apiContent) }) as ApiMessage);
    const append = (row: { role: 'user' | 'assistant'; content: unknown; text?: string; attachmentName?: string; cards?: Card[]; toolNames?: string[] }) => {
      const { content, ...rest } = row;
      return repo.agentMessages.create(ctx.orgId, { ...rest, conversationId, seq: seq++, apiContent: JSON.stringify(content) });
    };
    const sayOnly = async (message: string) => {
      emit({ type: 'step' });
      emit({ type: 'text', delta: message });
      // Shown to the person but kept out of what the model sees.
      await repo.agentMessages.create(ctx.orgId, { conversationId, seq: seq++, role: 'assistant', apiContent: 'null', text: message });
    };

    const content = [
      ...(attachment ? [documentBlock(attachment.mimeType, attachment.data)] : []),
      { type: 'text' as const, text: `<context>Today is ${new Date().toISOString().slice(0, 10)}.${attachment ? ` The user attached ${JSON.stringify(attachment.filename)} (attachmentId ${input.attachmentId}).` : ''}</context>` },
      { type: 'text' as const, text: input.text },
    ];
    messages.push({ role: 'user', content });
    await append({ role: 'user', content, text: input.text, attachmentName: attachment?.filename });
    if (conversation.title === 'New conversation') await repo.conversations.update(ctx.orgId, { _id: conversationId }, { title: input.text.slice(0, 60) });

    const tools = JSON.parse(conversation.toolsJson) as ApiTool[];
    const model = replacement ?? currentModel();
    for (let step = 0; step < MAX_STEPS; step++) {
      emit({ type: 'step' });
      const turn = await model.complete({ system: conversation.system, tools, messages: messages.filter((message) => message.content), onText: (delta) => emit({ type: 'text', delta }) });
      const said = turn.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n\n').trim();

      if (turn.stopReason === 'tool_use') {
        const calls = turn.content.filter((block) => block.type === 'tool_use');
        const results = [];
        const cards: Card[] = [];
        // In order, not in parallel: later calls often depend on what earlier ones created.
        for (const call of calls) {
          emit({ type: 'tool', name: call.name });
          const outcome = await runTool(ctx, call);
          for (const card of outcome.cards ?? []) if (!cards.some((known) => known.id === card.id)) cards.push(card);
          results.push({ type: 'tool_result' as const, tool_use_id: call.id, content: JSON.stringify(outcome.result ?? null), ...(outcome.isError && { is_error: true }) });
        }
        messages.push({ role: 'assistant', content: turn.content }, { role: 'user', content: results });
        // Saved as a pair, so a crash can never leave a tool call without its result.
        await append({ role: 'assistant', content: turn.content, text: said, cards, toolNames: calls.map((call) => call.name) });
        await append({ role: 'user', content: results });
        if (cards.length) emit({ type: 'cards', cards });
        continue;
      }
      if (turn.stopReason === 'end_turn' && turn.content.length) {
        await append({ role: 'assistant', content: turn.content, text: said });
        return;
      }
      await sayOnly(turn.stopReason === 'refusal' ? 'I can’t help with that request.' : 'I could not finish that answer. Nothing was paid. Please try asking in a smaller step.');
      return;
    }
    await sayOnly('That took more steps than I can do at once. Tell me which part to continue with.');
  } finally {
    await repo.conversations.update(ctx.orgId, { _id: conversationId }, { $unset: { busyUntil: 1 } });
  }
}
