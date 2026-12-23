import type { CookieOptions, Request, Response } from 'express';
import { env } from '../config/env';
import { SESSION_DAYS } from '../services/auth.service';

export const SESSION_COOKIE = 'crewpay_session';

const options = (): CookieOptions => {
  const { APP_URL, NODE_ENV } = env();
  return { path: '/', httpOnly: true, sameSite: 'lax', secure: APP_URL ? APP_URL.startsWith('https://') : NODE_ENV === 'production' };
};

export const setSession = (res: Response, token: string) => res.cookie(SESSION_COOKIE, token, { ...options(), maxAge: SESSION_DAYS * 86_400_000 });
export const clearSession = (res: Response) => res.clearCookie(SESSION_COOKIE, options());

export const readSession = (req: Request) =>
  req.get('cookie')?.split(/;\s*/).find((part) => part.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
