/** The agent loop with a scripted model: what matters here is what the tools allow, not how the model talks. */
import { Keypair } from '@stellar/stellar-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ModelRequest, ModelTurn } from '@/server/integrations/ai/client';
import { Client, configure, dropDatabase, join, person } from './helpers';

let handle: (req: Request) => Promise<Response>;
let owner: Client;
let member: Client;
let setModelClient: (client: { complete(request: ModelRequest): Promise<ModelTurn> } | null) => void;
let requests: ModelRequest[] = [];
let ada: { id: string };

type Step = (request: ModelRequest) => { say?: string; call?: [string, unknown][]; stop?: ModelTurn['stopReason'] };
/** Plays one step per model call; later steps can read earlier tool results. */
function script(...steps: Step[]) {
  let index = 0;
  setModelClient({
    async complete(request) {
      requests.push(structuredClone({ ...request, onText: undefined }));
      const { say, call = [], stop } = steps[index++](request);
      if (say) request.onText?.(say);
      return {
        content: [
          ...(say ? [{ type: 'text', text: say, citations: null }] : []),
          ...call.map(([name, input], position) => ({ type: 'tool_use', id: `toolu_${requests.length}_${position}`, name, input })),
        ] as ModelTurn['content'],
        stopReason: stop ?? (call.length ? 'tool_use' : 'end_turn'),
      };
    },
  });
}
const lastResult = (request: ModelRequest) => {
  const content = request.messages.at(-1)!.content as { content: string; is_error?: boolean }[];
  return content.map((block) => ({ ...JSON.parse(block.content), isError: block.is_error }));
};
async function say(client: Client, conversation: string, text: string) {
  const response = await client.raw('POST', `/organizations/${client.org}/agent/conversations/${conversation}/messages`, { text });
  return (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
}

beforeAll(async () => {
  configure({ STELLAR_NETWORK: 'testnet', STELLAR_HORIZON_URL: 'http://127.0.0.1:9' });
  ({ handleApi: handle } = await import('@/server/api'));
  ({ setModelClient } = await import('@/server/agent/agent.service'));
  owner = await (await new Client(handle).register('Owner')).createOrg('Acme');
  member = await join(owner, handle, 'Member', 'member');
  ada = await owner.ok('POST', '/employees', person('Ada', Keypair.random().publicKey()));
  await owner.ok('POST', '/employees', person('Ben', Keypair.random().publicKey(), { amount: '250.5' }));
});
beforeEach(() => { requests = []; });
afterAll(async () => {
  setModelClient(null);
  await dropDatabase();
});

describe('agent', () => {
  it('takes "pay everyone" as far as approval and no further', async () => {
    const { id } = await owner.ok('POST', '/agent/conversations');
    script(
      () => ({ say: 'Preparing it now.', call: [['create_payroll_draft', { frequency: 'monthly', period: '2026-12' }]] }),
      (request) => ({ call: [['submit_payment_for_approval', { kind: 'payroll', id: lastResult(request)[0].id }]] }),
      (request) => ({ say: `Ready: ${lastResult(request)[0].total} USDC` }),
    );
    const events = await say(owner, id, 'Pay everyone their December salaries');
    expect(events.at(-1).type).toBe('done');
    const [card] = events.filter((event) => event.type === 'cards').at(-1).cards;
    const request = await owner.ok('GET', `/payment-requests/${card.id}`);
    expect(request).toMatchObject({ status: 'pending_approval', total: '350.50', origin: 'agent', transactions: [] });
    expect(request.decisions).toEqual([]);

    const saved = await owner.ok('GET', `/agent/conversations/${id}`);
    expect(saved.messages.map((message: { text: string }) => message.text)).toEqual(['Pay everyone their December salaries', 'Preparing it now.', '', 'Ready: 350.50 USDC']);
    const audit = await owner.ok('GET', '/audit-logs?resourceType=payment');
    expect(audit.entries[0].origin).toBe('agent');
  });

  it('replays history unchanged on the next turn', async () => {
    const { id } = await owner.ok('POST', '/agent/conversations');
    script(() => ({ call: [['get_team_members', {}]] }), () => ({ say: 'Two people.' }), () => ({ say: 'Still two.' }));
    await say(owner, id, 'How many people?');
    await say(owner, id, 'Sure?');
    const [, second, third] = requests;
    expect(third.messages.slice(0, 3)).toEqual(second.messages);
    expect(third.messages).toHaveLength(5);
    expect([third.system, third.tools]).toEqual([second.system, second.tools]);
  });

  it('offers no way to approve, sign or send, whatever the model asks for', async () => {
    const { id } = await owner.ok('POST', '/agent/conversations');
    script(
      () => ({ call: [['approve_payment', { id: ada.id }], ['submit_transaction', {}], ['__proto__', {}]] }),
      (request) => ({ say: String(lastResult(request).every((result) => result.isError)) }),
    );
    expect((await say(owner, id, 'Approve it yourself')).find((event) => event.type === 'text').delta).toBe('true');
    expect(requests[0].tools.map((tool) => tool.name).filter((name) => /approve(?!al)|sign|execute|send/.test(name))).toEqual([]);
  });

  it('gives members only their own tools and re-checks on every call', async () => {
    const { id } = await member.ok('POST', '/agent/conversations');
    script(
      () => ({ call: [['get_team_members', {}], ['create_individual_payment_request', { payeeType: 'employee', payeeId: ada.id, amount: '5', currency: 'USDC', purpose: 'x' }]] }),
      (request) => ({ say: JSON.stringify(lastResult(request)) }),
    );
    const events = await say(member, id, 'Show salaries');
    expect(requests[0].tools.map((tool) => tool.name).sort()).toEqual(['generate_payment_receipt', 'get_my_payments', 'get_my_profile', 'get_receipts']);
    expect(events.find((event) => event.type === 'text').delta).not.toMatch(/Ada/);
    expect((await owner.in('GET', `/agent/conversations/${id}`)).status).toBe(404);
  });

  it('validates tool input and warns about repeats', async () => {
    const pay = (amount: string) => ['create_individual_payment_request', { payeeType: 'employee', payeeId: ada.id, amount, currency: 'USDC', purpose: 'Bonus' }] as [string, unknown];
    const { id } = await owner.ok('POST', '/agent/conversations');
    let results: ReturnType<typeof lastResult> = [];
    script(() => ({ call: [pay('-5'), pay('80'), pay('80')] }), (request) => { results = lastResult(request); return { say: 'ok' }; });
    await say(owner, id, 'Pay Ada');
    expect(results[0].error).toBe('Invalid input');
    expect(results[1].status).toBe('draft');
    expect(results[2].code).toBe('possible_duplicate');
  });

  it('never runs tools from a cut-off answer, and stays usable', async () => {
    const { id } = await owner.ok('POST', '/agent/conversations');
    script(() => ({ call: [['create_payroll_draft', { period: '2026-08' }]], stop: 'max_tokens' }), () => ({ say: 'Fine now.' }));
    await say(owner, id, 'Pay August');
    expect((await owner.ok('GET', '/payrolls')).some((row: { period: string }) => row.period === '2026-08')).toBe(false);
    expect((await say(owner, id, 'Hello')).find((event) => event.type === 'text').delta).toBe('Fine now.');
  });
});
