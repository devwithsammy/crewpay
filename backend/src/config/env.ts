import { z } from 'zod';

const optional = z.string().trim().optional().transform((value) => value || undefined);

export const DEFAULT_MODEL = 'anthropic/claude-opus-5.6';

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  APP_URL: optional,
  STELLAR_NETWORK: z.enum(['testnet', 'public', 'local']).default('testnet'),
  STELLAR_ALLOW_MAINNET: optional,
  STELLAR_HORIZON_URL: optional,
  STELLAR_USDC_ISSUER: optional,
  STELLAR_MAX_FEE_PER_OP: z.coerce.number().int().min(100).max(10_000_000).default(100_000),
  OPENROUTER_API_KEY: optional,
  OPENROUTER_MODEL: z.string().trim().default(DEFAULT_MODEL).transform((value) => value || DEFAULT_MODEL),
});

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;

/** Parsed on first use, so tests and scripts can set process.env before anything reads it. */
export function env(): Env {
  if (cached) return cached;
  const result = schema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Invalid environment: ${result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return (cached = result.data);
}
