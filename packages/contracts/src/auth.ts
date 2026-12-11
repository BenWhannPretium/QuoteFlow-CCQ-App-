import { z } from 'zod';

export const AuthMode = z.enum(['entra', 'dev']);
export type AuthMode = z.infer<typeof AuthMode>;

/** Data scope (architecture §3.2), mirrors `user_scope`. */
export const ScopeDto = z.discriminatedUnion('type', [
  z.object({ type: z.literal('all') }),
  z.object({ type: z.literal('owner') }),
  z.object({ type: z.literal('region'), values: z.array(z.string()) }),
  z.object({ type: z.literal('account_list'), values: z.array(z.string()) }),
]);
export type ScopeDto = z.infer<typeof ScopeDto>;

/** A dev-mode persona (AUTH_MODE=dev only): sent as the `x-dev-user` header. */
export const DevPersona = z.object({
  key: z.string(),
  roles: z.array(z.string()),
  scope: ScopeDto,
});
export type DevPersona = z.infer<typeof DevPersona>;

/**
 * Which deployment the SPA is talking to (`APP_ENVIRONMENT`). Every value but `prod` shows the
 * environment banner. `unset` = a production build with no APP_ENVIRONMENT (fails safe: banner on).
 */
export const AppEnvironment = z.enum(['local', 'test', 'prod', 'unset']);
export type AppEnvironment = z.infer<typeof AppEnvironment>;

/**
 * `GET /api/v1/auth/config` (public): what the SPA needs to start sign-in. Served at runtime so one
 * web build works in every environment. None of these values are secrets.
 */
export const AuthConfigResponse = z.discriminatedUnion('authMode', [
  z.object({
    authMode: z.literal('entra'),
    environment: AppEnvironment,
    tenantId: z.string(),
    spaClientId: z.string(),
    /** e.g. `api://<api-client-id>/access_as_user` */
    apiScope: z.string(),
  }),
  z.object({
    authMode: z.literal('dev'),
    environment: AppEnvironment,
    personas: z.array(DevPersona),
    /**
     * MCP-01: `SF_MODE`. `fake` = the synthetic Salesforce fixture. The local MCP server refuses to start
     * unless it is `fake` (dev sign-in alone says nothing about the data).
     */
    sfMode: z.enum(['fake', 'live']),
  }),
]);
export type AuthConfigResponse = z.infer<typeof AuthConfigResponse>;

/**
 * MCP-06: who sent the request, from the signed-in identity (`Actor.channel`, `Actor.clientApp`).
 * `web` / `web` for the web app; `agent` / `mcp-local` or the assistant's Entra client id (`azp`) for an
 * AI assistant acting for the user.
 */
export const MeClient = z.object({
  channel: z.enum(['web', 'agent']),
  clientApp: z.string(),
});
export type MeClient = z.infer<typeof MeClient>;

/** `GET /api/v1/me`: the signed-in user, effective roles, permissions, scope and feature flags. */
export const MeResponse = z.object({
  user: z.object({
    id: z.uuid(),
    displayName: z.string(),
    upn: z.string(),
    email: z.string().nullable(),
  }),
  /**
   * App roles without the `CCQ.` prefix (KAM, Pricing, …). Always the user's roles, for an assistant's
   * request too: the assistant acts as the user (MCP-06; the local MCP server's KAM check reads them).
   */
  roles: z.array(z.string()),
  /**
   * Permissions held by any role, qualified grants included; services still check each resource.
   * MCP-06: for an assistant's request (`client.channel` = `agent`), only the ones it can use: what the
   * routes open to assistants need, and the read permissions behind them (`permissionsForActor`).
   */
  permissions: z.array(z.string()),
  /** MCP-06: whether the request is the web app's or an AI assistant's, and which client. */
  client: MeClient,
  scope: ScopeDto,
  /** Boolean app settings the UI may branch on (e.g. g1Enabled). Never the control. */
  featureFlags: z.record(z.string(), z.boolean()),
  /**
   * FB-63 (N1210-26): the user's screen preferences, with the session so the first paint is right.
   * Absent (an app built without a database): the defaults.
   */
  uiPreferences: z.object({ showFieldDefinitions: z.boolean() }).optional(),
  authMode: AuthMode,
  /** The persona key when authMode is dev. */
  devPersona: z.string().optional(),
});
export type MeResponse = z.infer<typeof MeResponse>;

/** Request header carrying the dev persona key (AUTH_MODE=dev only). */
export const DEV_USER_HEADER = 'x-dev-user';

/**
 * MCP-01: request header naming the client app in AUTH_MODE=dev (ignored under Entra, where the token's
 * `azp` says it). Absent: the web app. One of `DEV_AGENT_CLIENTS`: an AI assistant's request, limited to
 * the routes open to assistants (MCP-06: it reads what its user reads). Any other value is refused
 * (401 `unknown_client`).
 */
export const DEV_CLIENT_HEADER = 'x-dev-client';

/** MCP-01: the `x-dev-client` values the API accepts, each an AI assistant (the local MCP server). */
export const DEV_AGENT_CLIENTS = ['mcp-local'] as const;
export type DevAgentClient = (typeof DEV_AGENT_CLIENTS)[number];
