import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { checkSyntheticGuard } from './guard';
import { createLocalQuoteFlowClient } from './local-client';
import { createQuoteFlowMcpServer } from './server';

/**
 * `pnpm mcp:local` (`node packages/mcp/quoteflow-mcp.mjs`, which calls `main`): the local MCP server over
 * stdio, for Claude Desktop or Claude Code on this computer.
 * stdout carries MCP messages only; everything else goes to stderr.
 *
 * - `QUOTEFLOW_API_URL` (default `http://localhost:3000`): the local API.
 * - `QUOTEFLOW_DEV_PERSONA` (required): the dev persona the assistant acts as, e.g. `kam`.
 * - `QUOTEFLOW_WEB_URL` (default `http://localhost:5173`): the web app, for the draft link.
 * - `QUOTEFLOW_MCP_FILES_DIR` (optional): the only folder `attach_to_draft` may read.
 *
 * It refuses to start (exit 1, with the reason on stderr) unless the synthetic-data guard passes.
 */
export async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const apiUrl = env.QUOTEFLOW_API_URL?.trim() || 'http://localhost:3000';
  const webUrl = env.QUOTEFLOW_WEB_URL?.trim() || 'http://localhost:5173';
  const guard = await checkSyntheticGuard({
    apiUrl,
    persona: env.QUOTEFLOW_DEV_PERSONA,
    client: (baseUrl, persona) => createLocalQuoteFlowClient({ baseUrl, persona }),
  });
  if (!guard.ok) {
    console.error(guard.message);
    process.exit(1);
  }
  const persona = env.QUOTEFLOW_DEV_PERSONA!.trim();
  const client = createLocalQuoteFlowClient({ baseUrl: new URL(apiUrl).origin, persona });
  const server = createQuoteFlowMcpServer({
    client,
    webUrl,
    filesDir: env.QUOTEFLOW_MCP_FILES_DIR,
  });
  await server.connect(new StdioServerTransport());
  console.error(
    `QuoteFlow MCP server: ${apiUrl} as ${persona} (${guard.me.roles.join(', ')}), local synthetic data. Files: ${env.QUOTEFLOW_MCP_FILES_DIR ?? 'off'}.`,
  );
}
