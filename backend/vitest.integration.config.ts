import { defineConfig } from 'vitest/config';
import 'dotenv/config';

export default defineConfig({
  test: {
    // Migration tests share a database-wide PostgreSQL advisory lock key.
    // Run integration files sequentially to avoid cross-file lock-test races.
    fileParallelism: false,
    environment: 'node',
    include: ['test/integration/**/*.test.ts'],
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
