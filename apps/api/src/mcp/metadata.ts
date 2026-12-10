import { entraIssuer } from '../auth/entra';
import type { McpHostedSettings } from '../config';

/** MCP-07: the two paths of the OAuth Protected Resource Metadata (RFC 9728); the same body on both. */
export const METADATA_PATHS = [
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
] as const;

/** RFC 9728 metadata, exactly the members Claude's connector docs ask for (read 2026-12-09 and 2026-12-10). */
export interface ProtectedResourceMetadata {
  resource: string;
  authorization_servers: [string];
  scopes_supported: string[];
  bearer_methods_supported: ['header'];
}

/**
 * The metadata for `POST /mcp`. One authorization server: the tenant's v2.0 issuer built with `entraIssuer`,
 * so it is exactly the issuer the verifier checks (`auth/entra.ts`).
 */
export function protectedResourceMetadata(
  settings: McpHostedSettings,
  tenantId: string,
): ProtectedResourceMetadata {
  return {
    resource: settings.resourceUrl,
    authorization_servers: [entraIssuer(tenantId)],
    scopes_supported: [...settings.scopes],
    bearer_methods_supported: ['header'],
  };
}

/**
 * The `WWW-Authenticate` challenge of a 401 from `/mcp` (Claude ignores it on a 200): where the metadata is,
 * and `error="invalid_token"` when a token was sent and refused (RFC 6750 §3: none when the request had no
 * token). **No `scope=`**, though the MCP authorization spec suggests one: Claude's docs (read 2026-12-10)
 * say Claude requests a challenge's scope as given, but without one requests `scopes_supported` plus
 * `offline_access` when the authorization server lists it (Entra does), which is what keeps a refresh token.
 */
export function mcpChallenge(settings: McpHostedSettings, tokenRefused: boolean): string {
  const params = [
    ...(tokenRefused ? ['error="invalid_token"'] : []),
    `resource_metadata="${settings.metadataUrl}"`,
  ];
  return `Bearer ${params.join(', ')}`;
}
