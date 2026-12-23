import type { RequestHandler } from 'express';
import { env } from '../config/env';
import { forbidden } from '../http/errors';

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.set({
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'content-security-policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  });
  next();
};

/** Cookies are sent automatically, so writes must come from our own pages. */
export const sameOrigin: RequestHandler = (req, _res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.get('origin');
  if (!origin) {
    // Browsers always send Origin on cross-site writes. Its absence means a non-browser client.
    if (req.get('sec-fetch-site') === 'cross-site') throw forbidden('Cross-site request blocked.');
    return next();
  }
  // The frontend forwards requests here and puts the address the browser used in x-forwarded-host.
  const { APP_URL } = env();
  const allowed = [req.get('x-forwarded-host'), req.get('host'), APP_URL && new URL(APP_URL).host];
  if (!URL.canParse(origin) || !allowed.includes(new URL(origin).host)) throw forbidden('Cross-site request blocked.');
  next();
};
