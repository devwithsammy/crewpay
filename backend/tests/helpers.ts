import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import mongoose from 'mongoose';

/** Call before importing anything from src: configuration is read once. */
export function configure(overrides: Record<string, string> = {}) {
  const base = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017';
  Object.assign(process.env, {
    MONGODB_URI: `${base.replace(/\/$/, '')}/crewpay_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`,
    JWT_SECRET: 'test-secret-test-secret-test-secret-1234', OPENROUTER_API_KEY: '', ...overrides,
  });
}

const stops: (() => void)[] = [];

/** Starts the Express app on a free port. Requests for http://test.local go there, the way the frontend forwards them. */
export async function startApi() {
  const { createApp } = await import('../src/app');
  const server = createServer(createApp());
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  stops.push(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return async (path: string, init: RequestInit) => fetch(`${base}${path}`, init);
}
export type Handle = Awaited<ReturnType<typeof startApi>>;

export async function dropDatabase() {
  stops.splice(0).forEach((stop) => stop());
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
export interface Reply { status: number; data: Json; error: Json; raw: Response }

export class Client {
  cookie = '';
  org = '';
  constructor(private handle: Handle) {}

  async raw(method: string, path: string, payload?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const response = await this.handle(`/api/v1${path}`, {
      method, headers: {
        ...(payload !== undefined && !(payload instanceof FormData) && { 'content-type': 'application/json' }),
        cookie: this.cookie, 'x-forwarded-host': 'test.local', origin: 'http://test.local', ...headers,
      },
      body: payload instanceof FormData ? payload : payload === undefined ? undefined : JSON.stringify(payload),
    });
    const cookie = response.headers.get('set-cookie');
    if (cookie) this.cookie = cookie.split(';')[0];
    return response;
  }

  async call(method: string, path: string, payload?: unknown, headers?: Record<string, string>): Promise<Reply> {
    const raw = await this.raw(method, path, payload, headers);
    const body = await raw.json() as { data?: Json; error?: Json };
    return { status: raw.status, data: body.data, error: body.error, raw };
  }

  /** Same, inside the current organization, failing loudly unless it succeeds. */
  async ok(method: string, path: string, payload?: unknown, headers?: Record<string, string>): Promise<Json> {
    const reply = await this.call(method, `/organizations/${this.org}${path}`, payload, headers);
    if (reply.status !== 200) throw new Error(`${method} ${path} -> ${reply.status} ${JSON.stringify(reply.error)}`);
    return reply.data;
  }
  in(method: string, path: string, payload?: unknown, headers?: Record<string, string>) {
    return this.call(method, `/organizations/${this.org}${path}`, payload, headers);
  }

  async register(name: string, address = `${name.toLowerCase().replace(/\W/g, '')}@example.com`) {
    const reply = await this.call('POST', '/auth/register', { name, email: address, password: 'correct-horse-battery' });
    if (reply.status !== 200) throw new Error(JSON.stringify(reply.error));
    return this;
  }
  async createOrg(name: string) {
    this.org = (await this.call('POST', '/organizations', { name })).data.id;
    return this;
  }
}

export async function join(owner: Client, handle: Handle, name: string, role: string) {
  const { path } = await owner.ok('POST', '/invitations', { role });
  const client = await new Client(handle).register(name);
  await client.call('POST', `/invitations/${path.split('/').pop()}/accept`);
  client.org = owner.org;
  return client;
}

export const sign = (xdr: string, passphrase: string, keypair: Keypair) => {
  const transaction = TransactionBuilder.fromXDR(xdr, passphrase);
  transaction.sign(keypair);
  return transaction.toXDR();
};

export const person = (fullName: string, walletAddress: string | undefined, extra: object = {}) => ({
  fullName, email: `${fullName.toLowerCase().replace(/\W/g, '')}@example.com`, jobTitle: 'Engineer', employmentType: 'employee',
  walletAddress, amount: '100', currency: 'USDC', frequency: 'monthly', ...extra,
});
