import { defineConfig } from 'vitest/config';

// The local MCP server end to end: its own database (`<TEST_DATABASE_URL>_mcp`, migrated and seeded with
// the synthetic data), a real API in AUTH_MODE=dev on port 3342, and an MCP client over stdio.
export default defineConfig({
  test: {
    name: 'mcp:integration',
    include: ['test/**/*.int.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 300_000,
  },
});
