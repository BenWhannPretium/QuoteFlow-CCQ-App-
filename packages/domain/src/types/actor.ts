import type { UserId } from './ids';
import type { Role } from './roles';

/** Mirrors `user_scope`: { scope_type: all | region | owner | account_list, values[] }. */
export type Scope =
  | { type: 'all' }
  | { type: 'owner' }
  | { type: 'region'; values: readonly string[] }
  | { type: 'account_list'; values: readonly string[] };

export type ScopeType = Scope['type'];

/**
 * MCP-01 (plan P0-3): who sent the request. `web` is a person in QuoteFlow (or the API's own jobs);
 * `agent` is an AI assistant acting for the signed-in user. Set at sign-in from the identity alone
 * (the dev `x-dev-client` header, the Entra token's `azp`), never from the route the request came in
 * on. Code that asks "is this an assistant?" reads `channel` and nothing else.
 */
export type ActorChannel = 'web' | 'agent';

/** `clientApp` of a request from the web app. */
export const WEB_CLIENT_APP = 'web';
/** `clientApp` of an actor the API builds for its own work (a job, a notification reader). */
export const SYSTEM_CLIENT_APP = 'system';

export interface Actor {
  userId: UserId;
  roles: readonly Role[];
  scope: Scope;
  /** MCP-01: `agent` for an AI assistant's request; see `ActorChannel`. */
  channel: ActorChannel;
  /** MCP-01: `web`, `system`, `mcp-local` (dev), or the assistant's Entra client id (`azp`). */
  clientApp: string;
}

/** MCP-01: the request is an AI assistant's. The one test for it (rule 9). */
export const isAgent = (actor: Pick<Actor, 'channel'>): boolean => actor.channel === 'agent';
