import { z } from 'zod';
import { env } from '../config/env';
import { connectDb } from '../db/connection';
import { authenticate, SESSION_DAYS } from '../services/auth.service';
import type { Actor, Ctx } from '../services/context';
import { loadContext } from '../services/organizations.service';
import { AppError, badRequest, forbidden } from './errors';

export const SESSION_COOKIE = 'crewpay_session';

export interface PublicRequest { req: Request; params: Record<string, string>; url: URL; ip: string }
export interface UserRequest extends PublicRequest { actor: Actor }
export interface OrgRequest extends UserRequest { ctx: Ctx }

type Result = Response | object | null | undefined | void;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Route =
  | { access: 'public'; handler: (request: PublicRequest) => Promise<Result> | Result }
  | { access: 'user'; handler: (request: UserRequest) => Promise<Result> | Result }
  | { access: 'org'; handler: (request: OrgRequest) => Promise<Result> | Result };
export type Routes = Record<`${Method} /${string}`, Route>;

export const open = (handler: (request: PublicRequest) => Promise<Result> | Result): Route => ({ access: 'public', handler });
export const user = (handler: (request: UserRequest) => Promise<Result> | Result): Route => ({ access: 'user', handler });
/** Path must contain :orgId. The caller's membership and role are loaded before the handler runs. */
export const org = (handler: (request: OrgRequest) => Promise<Result> | Result): Route => ({ access: 'org', handler });

export async function body<S extends z.ZodType>(request: PublicRequest, schema: S): Promise<z.output<S>> {
  let json: unknown;
  try {
    const raw = await request.req.text();
    if (raw.length > 1_000_000) throw badRequest('The request is too large.');
    json = raw ? JSON.parse(raw) : {};
  } catch (error) {
    throw error instanceof AppError ? error : badRequest('The request body is not valid JSON.');
  }
  return schema.parse(json);
}
export const query = <S extends z.ZodType>(request: PublicRequest, schema: S): z.output<S> =>
  schema.parse(Object.fromEntries([...request.url.searchParams].filter(([, value]) => value !== '')));

export const file = (data: Buffer | string, type: string, name: string, disposition: 'inline' | 'attachment' = 'attachment') =>
  new Response(typeof data === 'string' ? data : new Uint8Array(data), {
    headers: {
      'content-type': type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
      'content-disposition': `${disposition}; filename="${name.replace(/[^\w.-]+/g, '-')}"`,
    },
  });

const secure = () => env().NODE_ENV === 'production' && !env().APP_URL?.startsWith('http://');
export const sessionCookie = (token: string | null) =>
  `${SESSION_COOKIE}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_DAYS * 86_400 : 0}${secure() ? '; Secure' : ''}`;

const readCookie = (req: Request) =>
  req.headers.get('cookie')?.split(/;\s*/).find((part) => part.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);

/** Cookies are sent automatically, so writes must come from our own pages. */
function assertSameOrigin(req: Request, url: URL) {
  if (req.method === 'GET') return;
  const origin = req.headers.get('origin');
  if (!origin) {
    // Browsers always send Origin on cross-site writes. Its absence means a non-browser client.
    if (req.headers.get('sec-fetch-site') === 'cross-site') throw forbidden('Cross-site request blocked.');
    return;
  }
  const allowed = [req.headers.get('x-forwarded-host'), req.headers.get('host'), url.host, env().APP_URL && new URL(env().APP_URL!).host];
  if (!URL.canParse(origin) || !allowed.includes(new URL(origin).host)) throw forbidden('Cross-site request blocked.');
}

function match(pattern: string, path: string): Record<string, string> | null {
  const expected = pattern.split('/');
  const actual = path.split('/');
  if (expected.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (const [index, part] of expected.entries()) {
    // Ids and tokens are plain characters, so anything that would need decoding is not one of ours.
    if (part.startsWith(':') && /^[\w.~-]+$/.test(actual[index])) params[part.slice(1)] = actual[index];
    else if (part !== actual[index]) return null;
  }
  return params;
}

const json = (status: number, payload: unknown) => Response.json(payload, { status, headers: { 'cache-control': 'no-store' } });

export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) return json(error.status, { error: { code: error.code, message: error.message, details: error.details } });
  if (error instanceof z.ZodError) {
    const fields = Object.fromEntries(error.issues.map((issue) => [issue.path.join('.') || 'form', issue.message]).reverse());
    return json(422, { error: { code: 'validation_failed', message: error.issues[0]?.message ?? 'Check the form and try again.', fields } });
  }
  console.error('Unhandled API error', error);
  return json(500, { error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
}

export function createRouter(routes: Routes, prefix: string) {
  const table = Object.entries(routes).map(([key, route]) => {
    const [method, pattern] = key.split(' ');
    return { method, pattern, route };
  });
  return async (req: Request): Promise<Response> => {
    try {
      const url = new URL(req.url);
      const path = url.pathname.slice(prefix.length).replace(/\/$/, '') || '/';
      const candidates = table.flatMap((entry) => {
        const params = match(entry.pattern, path);
        return params ? [{ ...entry, params }] : [];
      });
      const found = candidates.find((entry) => entry.method === req.method);
      if (!found) {
        throw candidates.length ? new AppError(405, 'method_not_allowed', 'Method not allowed.') : new AppError(404, 'not_found', 'There is nothing at this address.');
      }
      assertSameOrigin(req, url);
      await connectDb();
      const base: PublicRequest = { req, params: found.params, url, ip: req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local' };
      let result: Result;
      if (found.route.access === 'public') result = await found.route.handler(base);
      else {
        const actor = await authenticate(readCookie(req));
        result = found.route.access === 'user'
          ? await found.route.handler({ ...base, actor })
          : await found.route.handler({ ...base, actor, ctx: await loadContext(actor, found.params.orgId) });
      }
      return result instanceof Response ? result : json(200, { data: result ?? null });
    } catch (error) {
      return errorResponse(error);
    }
  };
}
