import { Keypair } from '@stellar/stellar-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, configure, dropDatabase, join, person } from './helpers';

const wallet = () => Keypair.random().publicKey();
let handle: (req: Request) => Promise<Response>;
let owner: Client;
let admin: Client;
let approver: Client;
let member: Client;
let stranger: Client;
let ada: { id: string };

beforeAll(async () => {
  // Port 9 refuses connections, which is how these tests see an unreachable network.
  configure({ STELLAR_NETWORK: 'testnet', STELLAR_HORIZON_URL: 'http://127.0.0.1:9' });
  ({ handleApi: handle } = await import('@/server/api'));
  owner = await (await new Client(handle).register('Owner')).createOrg('Acme');
  [admin, approver, member] = [await join(owner, handle, 'Admin', 'admin'), await join(owner, handle, 'Approver', 'approver'), await join(owner, handle, 'Member', 'member')];
  stranger = await (await new Client(handle).register('Stranger')).createOrg('Rival');
  ada = await owner.ok('POST', '/employees', person('Ada', wallet()));
});
afterAll(dropDatabase);

const draftPayment = async (client: Client, amount: string) =>
  (await client.ok('POST', '/payment-requests', { payeeType: 'employee', payeeId: ada.id, amount, currency: 'USDC', purpose: 'Test' })).id as string;
const submitted = async (client: Client, amount: string) => {
  const id = await draftPayment(client, amount);
  await client.ok('POST', `/payment-requests/${id}/submit`);
  return id;
};

describe('sessions', () => {
  it('rejects bad credentials with one message and blocks cross-site writes', async () => {
    const anonymous = new Client(handle);
    const wrong = await anonymous.call('POST', '/auth/login', { email: 'owner@example.com', password: 'nope' });
    const missing = await anonymous.call('POST', '/auth/login', { email: 'ghost@example.com', password: 'nope' });
    expect([wrong.status, wrong.error.message]).toEqual([missing.status, missing.error.message]);
    expect((await anonymous.call('GET', '/me')).status).toBe(401);
    expect((await owner.call('POST', '/organizations', { name: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
  });
  it('revokes every session at once', async () => {
    const client = await new Client(handle).register('Leaver');
    const stolen = client.cookie;
    await client.call('POST', '/auth/logout-everywhere');
    client.cookie = stolen;
    expect((await client.call('GET', '/me')).status).toBe(401);
  });
  it('sets a hardened cookie and never returns the password hash', async () => {
    const response = await new Client(handle).raw('POST', '/auth/login', { email: 'owner@example.com', password: 'correct-horse-battery' });
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax/);
    expect(await response.text()).not.toMatch(/passwordHash/);
  });
});

describe('tenant isolation', () => {
  it('hides one organization from another', async () => {
    const own = stranger.org;
    stranger.org = owner.org;
    expect((await stranger.in('GET', '/employees')).status).toBe(404);
    stranger.org = own;
    expect((await stranger.in('GET', `/employees/${ada.id}`)).status).toBe(404);
    expect((await stranger.in('PUT', `/employees/${ada.id}`, person('Ada', wallet()))).status).toBe(404);
    expect((await stranger.in('POST', '/payment-requests', { payeeType: 'employee', payeeId: ada.id, amount: '1', currency: 'USDC', purpose: 'x' })).status).toBe(404);
  });
});

describe('roles', () => {
  it('limits members to their own records', async () => {
    for (const path of ['/employees', '/dashboard', '/payrolls', '/invoices', '/transactions', '/expenses', '/audit-logs', '/members', '/reports/expenses.csv']) {
      expect((await member.in('GET', path)).status, path).toBe(403);
    }
    expect(await member.ok('GET', '/me/payments')).toEqual([]);
    expect(await member.ok('GET', '/receipts')).toEqual([]);
  });
  it('stops admins from granting themselves approval power', async () => {
    expect((await admin.in('POST', '/invitations', { role: 'approver' })).status).toBe(403);
    expect((await admin.in('POST', '/invitations', { role: 'member', email: 'new@example.com' })).status).toBe(200);
    const { members } = await admin.ok('GET', '/members');
    const self = members.find((row: { name: string }) => row.name === 'Admin');
    expect((await admin.in('PATCH', `/members/${self.userId}`, { role: 'owner' })).status).toBe(403);
    expect((await admin.in('PATCH', '', { approvalPolicy: { mode: 'single', allowOwnerSelfApproval: true } })).status).toBe(403);
  });
  it('keeps at least one owner', async () => {
    const { members } = await owner.ok('GET', '/members');
    const { userId } = members.find((row: { role: string }) => row.role === 'owner');
    expect((await owner.in('PATCH', `/members/${userId}`, { role: 'member' })).status).toBe(422);
    expect((await owner.in('DELETE', `/members/${userId}`)).status).toBe(422);
  });
});

describe('invitations', () => {
  it('works once, only for the invited email, and links the payroll record', async () => {
    const grace = await owner.ok('POST', '/employees', person('Grace', undefined));
    const { path } = await owner.ok('POST', '/invitations', { role: 'member', employeeId: grace.id });
    const token = path.split('/').pop();
    expect((await stranger.call('POST', `/invitations/${token}/accept`)).status).toBe(403);
    const client = await new Client(handle).register('Grace');
    client.org = (await client.call('POST', `/invitations/${token}/accept`)).data.organizationId;
    expect((await client.call('POST', `/invitations/${token}/accept`)).status).toBe(404);
    expect((await client.ok('GET', '/me/profile')).fullName).toBe('Grace');
    const address = wallet();
    await client.ok('PATCH', '/me/profile', { fullName: 'Grace H', walletAddress: address, amount: '999999' });
    expect(await owner.ok('GET', `/employees/${grace.id}`)).toMatchObject({ fullName: 'Grace H', walletAddress: address, amount: '100.00' });
  });
  it('replaces an earlier link for the same person', async () => {
    const first = await owner.ok('POST', '/invitations', { role: 'member', email: 'twice@example.com' });
    await owner.ok('POST', '/invitations', { role: 'member', email: 'twice@example.com' });
    expect((await stranger.call('GET', `/invitations/${first.path.split('/').pop()}`)).status).toBe(404);
  });
});

describe('validation', () => {
  it('refuses secret keys and bad addresses', async () => {
    const secret = await owner.in('POST', '/employees', person('Leaky', Keypair.random().secret()));
    expect(secret.error.fields.walletAddress).toMatch(/secret key/i);
    expect(JSON.stringify(secret.error)).not.toMatch(/S[A-Z2-7]{55}/);
    const typo = wallet().replace(/.$/, (last) => (last === 'A' ? 'B' : 'A'));
    expect((await owner.in('POST', '/employees', person('Typo', typo))).status).toBe(422);
    expect((await owner.in('POST', '/employees', person('Ada', wallet()))).status).toBe(409);
  });
  it('accepts documents by content, not by name', async () => {
    const upload = (content: string, name: string) => {
      const form = new FormData();
      form.set('file', new File([content], name, { type: 'application/pdf' }));
      return owner.in('POST', '/attachments', form);
    };
    expect((await upload('<script>alert(1)</script>', 'invoice.pdf')).status).toBe(422);
    const saved = await upload('%PDF-1.4 test', 'invoice.pdf');
    const response = await owner.raw('GET', `/organizations/${owner.org}/attachments/${saved.data.id}`);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(await response.text()).toBe('%PDF-1.4 test');
  });
});

describe('approvals', () => {
  it('needs a different person unless an owner may self-approve', async () => {
    const byAdmin = await submitted(admin, '10');
    expect((await admin.in('POST', `/payment-requests/${byAdmin}/approve`, {})).status).toBe(403);
    expect((await member.in('POST', `/payment-requests/${byAdmin}/approve`, {})).status).toBe(403);
    expect((await approver.ok('POST', `/payment-requests/${byAdmin}/approve`, {})).status).toBe('approved');
    expect((await owner.ok('POST', `/payment-requests/${await submitted(owner, '11')}/approve`, {})).status).toBe('approved');

    await owner.ok('PATCH', '', { approvalPolicy: { mode: 'single', allowOwnerSelfApproval: false } });
    expect((await owner.in('POST', `/payment-requests/${await submitted(owner, '12')}/approve`, {})).status).toBe(403);
  });
  it('collects two approvals, even when they arrive together', async () => {
    await owner.ok('PATCH', '', { approvalPolicy: { mode: 'two', allowOwnerSelfApproval: true } });
    const id = await submitted(admin, '13');
    // Loosening the policy later does not affect a request already in flight.
    await owner.ok('PATCH', '', { approvalPolicy: { mode: 'single', allowOwnerSelfApproval: true } });
    await owner.ok('POST', `/payment-requests/${id}/approve`, {});
    expect((await owner.in('POST', `/payment-requests/${id}/approve`, {})).status).toBe(409);
    expect((await owner.ok('GET', `/payment-requests/${id}`)).status).toBe('pending_approval');
    expect((await approver.ok('POST', `/payment-requests/${id}/approve`, {})).status).toBe('approved');

    await owner.ok('PATCH', '', { approvalPolicy: { mode: 'two', allowOwnerSelfApproval: true } });
    const race = await submitted(admin, '14');
    await Promise.all([owner, approver].map((client) => client.ok('POST', `/payment-requests/${race}/approve`, {})));
    expect((await owner.ok('GET', `/payment-requests/${race}`)).status).toBe('approved');
    await owner.ok('PATCH', '', { approvalPolicy: { mode: 'single', allowOwnerSelfApproval: true } });
  });
  it('will not execute without approval or a treasury wallet', async () => {
    const id = await submitted(admin, '15');
    const reply = await owner.in('POST', `/payment-requests/${id}/prepare`, { walletId: ada.id });
    expect(reply.status).toBe(422);
    expect((await admin.in('POST', `/payment-requests/${id}/prepare`, { walletId: ada.id })).status).toBe(403);
  });
});

describe('duplicate protection', () => {
  it('honours idempotency keys', async () => {
    const payload = { payeeType: 'employee', payeeId: ada.id, amount: '77', currency: 'USDC', purpose: 'Once' };
    // Several at once, so that some arrive after the first is saved but before they have looked for it.
    const replies = await Promise.all([1, 2, 3, 4, 5, 6].map(() => admin.ok('POST', '/payment-requests', payload, { 'idempotency-key': 'abc' })));
    expect(new Set(replies.map((reply) => reply.id)).size).toBe(1);
    const again = await admin.in('POST', '/payment-requests', payload);
    expect(again.error.code).toBe('possible_duplicate');
    expect((await admin.in('POST', '/payment-requests', { ...payload, confirmDuplicate: true })).status).toBe(200);
  });
  it('pays each person once per period, and frees the period on rejection', async () => {
    const run = await admin.ok('POST', '/payrolls', { frequency: 'monthly', period: '2026-11' });
    expect(run.employees).toBe(2);
    const again = await admin.in('POST', '/payrolls', { frequency: 'monthly', period: '2026-11' });
    expect(again.error.details.excluded[0].reason).toMatch(/Already in a payroll for November 2026/);
    const { id } = await admin.ok('POST', `/payrolls/${run.id}/submit`);
    expect((await admin.in('POST', `/payrolls/${run.id}/submit`)).status).toBe(409);
    expect((await admin.in('PATCH', `/payrolls/${run.id}/items/${run.items[0].id}`, { bonus: '5' })).status).toBe(409);
    await approver.in('POST', `/payment-requests/${id}/reject`, { note: 'Wrong month' });
    expect((await admin.ok('GET', `/payrolls/${run.id}`)).status).toBe('rejected');
    expect((await admin.in('POST', '/payrolls', { frequency: 'monthly', period: '2026-11' })).status).toBe(200);
  });
  it('survives two payrolls created at the same moment', async () => {
    const replies = await Promise.all([1, 2, 3].map(() => admin.in('POST', '/payrolls', { frequency: 'monthly', period: '2026-10' })));
    expect(replies.filter((reply) => reply.status === 200)).toHaveLength(1);
    expect((await admin.ok('GET', '/payrolls')).filter((row: { period: string }) => row.period === '2026-10')).toHaveLength(1);
  });
});

describe('payroll arithmetic', () => {
  it('applies bonuses and deductions exactly', async () => {
    const run = await admin.ok('POST', '/payrolls', { frequency: 'monthly', period: '2026-09', employeeIds: [ada.id], adjustments: [{ employeeId: ada.id, bonus: '10.1', deduction: '0.2' }] });
    expect(run.total).toBe('109.90');
    expect((await admin.ok('PATCH', `/payrolls/${run.id}/items/${run.items[0].id}`, { base: '50' })).total).toBe('59.90');
    expect((await admin.in('PATCH', `/payrolls/${run.id}/items/${run.items[0].id}`, { deduction: '500' })).status).toBe(422);
  });
});

describe('when Stellar is unreachable', () => {
  it('says so instead of inventing numbers', async () => {
    const id = await submitted(admin, '16');
    expect((await owner.in('GET', `/payment-requests/${id}/preflight`)).error.code).toBe('stellar_unreachable');
    expect((await owner.ok('GET', '/dashboard')).totals.paid).toBe('0.00');
  });
});

describe('expenses and audit', () => {
  it('separates manual records and neutralises spreadsheet formulas', async () => {
    await admin.ok('POST', '/expenses', { description: '=HYPERLINK("x")', category: 'Travel', amount: '40.25', currency: 'USDC', date: '2026-12-01' });
    const report = await owner.ok('GET', '/expenses?from=2026-12-01&to=2026-12-31');
    expect(report).toMatchObject({ total: '40.25', manual: '40.25', verified: '0.00' });
    const csv = await (await owner.raw('GET', `/organizations/${owner.org}/reports/expenses.csv`)).text();
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    const pdf = await owner.raw('GET', `/organizations/${owner.org}/reports/expenses.pdf`);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('keeps an append-only trail', async () => {
    const { entries } = await approver.ok('GET', '/audit-logs?resourceType=payment');
    expect(entries.map((entry: { action: string }) => entry.action)).toContain('payment.approved');
    const { AuditLog } = await import('@/server/db/models');
    await expect(AuditLog.updateMany({}, { summary: 'x' })).rejects.toThrow(/append-only/);
    await expect(AuditLog.deleteMany({})).rejects.toThrow(/append-only/);
  });
});
