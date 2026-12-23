import path from 'node:path';
import { defineConfig } from 'vitest/config';

export const shared = { alias: { '@': path.resolve(import.meta.dirname, 'src') } };

export default defineConfig({
  resolve: shared,
  test: { include: ['tests/*.test.ts'], exclude: ['tests/*.network.test.ts'], testTimeout: 20_000, hookTimeout: 30_000 },
});
