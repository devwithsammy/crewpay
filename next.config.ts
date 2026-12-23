import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  serverExternalPackages: ['mongoose', '@react-pdf/renderer', '@stellar/stellar-sdk'],
  // Fonts are read from disk when PDFs are rendered, so they must ship with the API function.
  outputFileTracingIncludes: { '/api/v1/**': ['./src/assets/fonts/*'] },
  poweredByHeader: false,
  headers: async () => [
    { source: '/:path*', headers: securityHeaders },
    // Shared receipts and invitations carry a secret in the URL.
    { source: '/(r|invite)/:path*', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'X-Robots-Tag', value: 'noindex' }] },
  ],
};

export default config;
