import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * MCP-07: what one tool call or prompt read (one JSON-RPC request in a `POST /mcp`) did, for its
 * `tool_call` audit row. A batch runs its calls side by side, so each call has its own context, kept in
 * async local storage for the time the call runs.
 */
export interface McpCallContext {
  /** The ids of the inner `/api/v1` requests the call made (their own audit rows carry these ids). */
  innerRequestIds: string[];
  /** The last API refusal the call met (`QuoteFlowApiError`), for the row's `code` and `status`. */
  lastError?: { status: number; code: string };
}

export const mcpCallContext = new AsyncLocalStorage<McpCallContext>();
