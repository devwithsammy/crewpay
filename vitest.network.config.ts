import { defineConfig } from 'vitest/config';
import { shared } from './vitest.config.ts';

/** Real transactions on a real Stellar network (local quickstart by default). See README. */
export default defineConfig({
  resolve: shared,
  test: { include: ['tests/*.network.test.ts'], testTimeout: 120_000, hookTimeout: 120_000 },
});
