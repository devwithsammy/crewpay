import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

/** The browser only ever talks to this app, which forwards /api/v1 to Express. So cookies stay first-party and no CORS is needed. */
const apiUrl = (process.env.API_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');

const config: NextConfig = {
  transpilePackages: ['@crewpay/shared'],
  // Agent turns and ledger confirmation can take a while. The default limit is 30 seconds.
  experimental: { proxyTimeout: 120_000 },
  rewrites: async () => [{ source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` }],
  poweredByHeader: false,
  headers: async () => [
    { source: '/:path*', headers: securityHeaders },
    // Shared receipts and invitations carry a secret in the URL.
    { source: '/(r|invite)/:path*', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'X-Robots-Tag', value: 'noindex' }] },
  ],
};

export default config;
