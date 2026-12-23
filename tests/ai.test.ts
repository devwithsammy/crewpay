/** The OpenRouter wire format, against a fake server, and the scripted demo model, against the real tools. */
import { readFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ApiMessage } from '@/server/integrations/ai/types';
import { readValue, writeValue } from '../scripts/env-file';
import { Client, configure, dropDatabase, join, person } from './helpers';

const sse = (...chunks: unknown[]) => new Response([': OPENROUTER PROCESSING', ...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}`), 'data: [DONE]', ''].join('\n\n'), { headers: { 'content-type': 'text/event-stream' } });
const delta = (value: object, finish_reason: string | null = null) => ({ choices: [{ delta: value, finish_reason }] });

describe('OpenRouter', () => {
  let client: typeof import('@/server/integrations/ai/openrouter');
  let sent: Record<string, never>[] = [];
  const answer = (...responses: (() => Response)[]) => {
    sent = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return responses[Math.min(sent.length, responses.length) - 1]();
    });
  };
  const ask = (onText?: (text: string) => void, messages: ApiMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }]) =>
    client.openRouterModel.complete({ system: 'Be brief', tools: [{ name: 'look', description: 'Looks', input_schema: { type: 'object' } }], messages, onText });

  beforeAll(async () => {
    vi.resetModules();
    configure({ OPENROUTER_API_KEY: 'test-key', OPENROUTER_MODEL: 'some/model' });
    client = await import('@/server/integrations/ai/openrouter');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  afterAll(() => { vi.resetModules(); });

  it('joins streamed text, tool calls and reasoning, and sends them back in order', async () => {
    answer(() => sse(
      delta({ reasoning_details: [{ type: 'reasoning.text', text: 'Let me ', index: 0, signature: null }] }),
      delta({ reasoning_details: [{ type: 'reasoning.text', text: 'look', index: 0, signature: 'sig' }] }),
      delta({ content: 'Look' }), delta({ content: 'ing.' }),
      delta({ tool_calls: [{ index: 0, id: 'call_0', function: { name: 'look', arguments: '{"a"' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }, { index: 1, id: 'call_1', function: { name: 'look', arguments: '' } }] }),
      delta({}, 'tool_calls'),
    ));
    const heard: string[] = [];
    const turn = await ask((text) => heard.push(text));
    expect(heard).toEqual(['Look', 'ing.']);
    expect(turn.stopReason).toBe('tool_use');
    const calls = turn.content.filter((block) => block.type === 'tool_use');
    expect(calls.map((call) => call.input)).toEqual([{ a: 1 }, {}]);

    await ask(undefined, [
      { role: 'user', content: [{ type: 'text', text: 'Hi' }] }, { role: 'assistant', content: turn.content },
      { role: 'user', content: calls.map((call) => ({ type: 'tool_result', tool_use_id: call.id, content: '"ok"' })) },
    ]).catch(() => null);
    const [, , assistant, first, second] = sent[1].messages as Record<string, unknown>[];
    expect(assistant).toMatchObject({ content: 'Looking.', reasoning_details: [{ text: 'Let me look', signature: 'sig' }], tool_calls: [{ id: 'call_0' }, { id: 'call_1' }] });
    expect([first, second]).toMatchObject([{ role: 'tool', tool_call_id: 'call_0' }, { role: 'tool', tool_call_id: 'call_1' }]);
  });

  it('gives repeated provider ids a new id of our own, because payments rely on it', async () => {
    answer(() => sse(delta({ tool_calls: [{ index: 0, id: 'call_0', function: { name: 'look', arguments: '{}' } }] }, 'stop')));
    const ids = (await Promise.all([ask(), ask()])).flatMap((turn) => turn.content.flatMap((block) => (block.type === 'tool_use' ? [block.id] : [])));
    expect(new Set(ids).size).toBe(2);
  });

  it('never returns a tool call from a cut-off answer', async () => {
    answer(() => sse(delta({ tool_calls: [{ index: 0, id: 'x', function: { name: 'look', arguments: '{"amount":"8' } }] }, 'length')));
    expect(await ask()).toEqual({ content: [], stopReason: 'max_tokens' });
  });

  it('asks again when an answer breaks off, but not once the person has seen part of it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const whole = () => sse(delta({ content: 'Hello' }, 'stop'));
    answer(() => sse(delta({})), whole);
    expect((await ask()).content).toEqual([{ type: 'text', text: 'Hello' }]);
    answer(() => sse(delta({ content: 'Hel' })), whole);
    await expect(ask(() => {})).rejects.toMatchObject({ code: 'ai_unreachable' });
    expect(sent).toHaveLength(1);
  });

  it('explains provider errors, before and during the answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [status, code] of [[401, 'ai_auth'], [402, 'ai_credits'], [404, 'ai_model'], [429, 'ai_busy'], [500, 'ai_error']] as const) {
      answer(() => Response.json({ error: { code: status, message: 'no' } }, { status }));
      await expect(ask()).rejects.toMatchObject({ code });
    }
    answer(() => sse({ error: { code: 429, message: 'slow down' }, choices: [delta({}, 'error').choices[0]] }));
    await expect(ask()).rejects.toMatchObject({ code: 'ai_busy' });
  });

  it('reads an invoice, even from a model that wraps its JSON', async () => {
    const fields = { vendorName: 'Acme', invoiceNumber: '7', amount: '10.00', statedCurrency: 'USD', issueDate: null, dueDate: null, description: null, category: 'Software', walletAddress: null };
    const file = { type: 'file' as const, mimeType: 'application/pdf', data: 'AAAA' };
    answer(() => sse(delta({ content: `\`\`\`json\n${JSON.stringify(fields)}\n\`\`\`` }, 'stop')));
    expect(await client.readInvoice(file)).toEqual(fields);
    expect(JSON.stringify(sent[0].messages)).toContain('data:application/pdf;base64,AAAA');
    answer(() => sse(delta({ content: 'I cannot read it' }, 'stop')));
    await expect(client.readInvoice(file)).rejects.toMatchObject({ code: 'extraction_failed' });
  });
});

describe('demo mode', () => {
  let owner: Client;
  let member: Client;
  const say = async (client: Client, text: string, attachmentId?: string) => {
    const { id } = await client.ok('POST', '/agent/conversations');
    const response = await client.raw('POST', `/organizations/${client.org}/agent/conversations/${id}/messages`, { text, attachmentId });
    const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
    expect(events.at(-1).type).toBe('done');
    return { text: events.filter((event) => event.type === 'text').map((event) => event.delta).join(''), cards: events.flatMap((event) => event.cards ?? []) };
  };
  const requests = () => owner.ok('GET', '/payment-requests');
  const upload = async (data: Buffer) => {
    const form = new FormData();
    form.set('file', new File([new Uint8Array(data)], 'invoice.pdf', { type: 'application/pdf' }));
    return (await owner.ok('POST', '/attachments', form)).id as string;
  };

  beforeAll(async () => {
    vi.resetModules();
    configure({ STELLAR_NETWORK: 'testnet', STELLAR_HORIZON_URL: 'http://127.0.0.1:9' });
    const { handleApi } = await import('@/server/api');
    owner = await (await new Client(handleApi).register('Owner')).createOrg('Acme');
    member = await join(owner, handleApi, 'Member', 'member');
    await owner.ok('POST', '/employees', person('John Mercer', Keypair.random().publicKey()));
    await owner.ok('POST', '/employees', person('Ada Obi', undefined));
    await owner.ok('POST', '/vendors', { name: 'Northwind Hosting', category: 'Infrastructure', walletAddress: Keypair.random().publicKey() });
  });
  afterAll(dropDatabase);

  it('says that it is a demo', async () => {
    expect((await owner.call('GET', '/me')).data.agent).toEqual({ demo: true });
    expect((await say(owner, 'Tell me a joke')).text).toMatch(/demo mode/);
  });

  it('refuses payment requests it would only partly understand', async () => {
    for (const text of ['Pay everyone except John', 'Pay everyone their November salaries', 'Pay everyone a 50 bonus', 'Pay the team weekly', 'Pay John']) expect((await say(owner, text)).cards).toEqual([]);
    expect(await requests()).toHaveLength(0);
  });

  it('prepares payroll through the real tools and stops at approval', async () => {
    const { text, cards } = await say(owner, 'Pay everyone their salaries for this month');
    expect(text).toMatch(/100\.00 USDC to 1 person/);
    expect(text).toMatch(/Ada Obi: No wallet address/);
    expect(await owner.ok('GET', `/payment-requests/${cards.at(-1).id}`)).toMatchObject({ status: 'pending_approval', decisions: [], transactions: [] });
    expect((await say(owner, 'Pay everyone their salaries')).text).toMatch(/Already in a payroll/);
  });

  it('pays one named person, with the amount and purpose as typed', async () => {
    const { cards } = await say(owner, 'Pay John $1,800.50 for his December work');
    expect(await owner.ok('GET', `/payment-requests/${cards.at(-1).id}`)).toMatchObject({ total: '1800.50', currency: 'USDC', purpose: 'his December work', status: 'pending_approval' });
    expect((await say(owner, 'Pay Zed 5')).text).toMatch(/could not find/);
  });

  it('reads the sample invoice and no other, then prepares its payment', async () => {
    const other = await upload(Buffer.from('%PDF-1.4 something else'));
    expect((await say(owner, 'Save this', other)).text).toMatch(/only read the sample invoice/);
    expect((await owner.in('POST', `/attachments/${other}/extract`)).error.code).toBe('demo_only_sample');

    const sample = await upload(readFileSync('public/sample-invoice.pdf'));
    expect(await owner.ok('POST', `/attachments/${sample}/extract`)).toMatchObject({ invoiceNumber: 'NW-2042', amount: '2.40' });
    expect((await say(owner, 'Save this', sample)).text).toMatch(/Saved invoice \*\*NW-2042/);
    expect((await say(owner, 'Show me all unpaid invoices')).text).toMatch(/NW-2042 \| Northwind Hosting \| 2\.40 USDC/);
    expect((await say(owner, 'Pay invoice NW-2042')).text).toMatch(/2\.40 USDC to 1 person/);
  });

  it('answers the other examples', async () => {
    expect((await say(owner, 'How much have we spent this month?')).text).toMatch(/0\.00 USDC/);
    expect((await say(owner, 'Who has not received their payment this month?')).text).toMatch(/John Mercer/);
    expect((await say(owner, 'What is our balance?')).text).toMatch(/No treasury wallet/);
    expect((await say(member, 'Show my payments')).text).toMatch(/no confirmed payments/);
    expect((await say(member, 'Open my latest receipt')).text).toMatch(/no receipts/);
  });

  it('keeps members to their own role', async () => {
    const { text, cards } = await say(member, 'Pay everyone their salaries');
    expect(text).toMatch(/role does not allow/);
    expect(cards).toEqual([]);
  });
});

describe('.env editing', () => {
  it('changes one value and keeps comments and Windows line endings', () => {
    const text = '# Note\r\nA=1\r\nKEY=\r\n';
    const changed = writeValue(text, 'KEY', 'sk-or-1');
    expect(changed).toBe('# Note\r\nA=1\r\nKEY=sk-or-1\r\n');
    expect(readValue(changed, 'KEY')).toBe('sk-or-1');
    expect(writeValue(text, 'NEW', 'a#b')).toBe(`${text}NEW="a#b"\r\n`);
    expect(() => writeValue(text, 'KEY', 'a$b')).toThrow(/%24/);
  });
});
