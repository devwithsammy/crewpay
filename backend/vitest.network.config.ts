import { defineConfig } from 'vitest/config';

/** Real transactions on a real Stellar network (local quickstart by default). See README. */
export default defineConfig({
  test: { include: ['tests/*.network.test.ts'], testTimeout: 120_000, hookTimeout: 120_000 },
});
