import { DEV_AGENT_CLIENTS, type DevPersona } from '@ccq/contracts';
import { PERSONA_DEFS, personaOid } from '@ccq/db/personas';

import {
  AuthError,
  UNKNOWN_CLIENT_MESSAGE,
  WEB_CLIENT,
  type Identity,
  type IdentityClient,
} from './identity';

/**
 * AUTH_MODE=dev only. Personas are the synthetic seed users (`packages/db/seeds/synthetic/personas.ts`):
 * one per role, a multi-role user, owner- and region-scoped KAMs and an owner-scoped Engineer.
 * config.ts refuses to boot with AUTH_MODE=dev in production.
 */
export const devPersonas = (): DevPersona[] =>
  PERSONA_DEFS.map((p) => ({
    key: p.key,
    roles: [...p.roles],
    scope: p.scope.type === 'region' ? { type: 'region', values: [...p.scope.values] } : p.scope,
  }));

/**
 * MCP-01: the client app from the `x-dev-client` header. Absent: the web app. One of
 * `DEV_AGENT_CLIENTS` (`mcp-local`): an AI assistant. Anything else, an empty value included: 401
 * `unknown_client`. AUTH_MODE=dev only (the auth plugin never reads the header under Entra).
 */
export function devClient(header: string | undefined): IdentityClient {
  if (header === undefined) return WEB_CLIENT;
  const known = DEV_AGENT_CLIENTS.find((c) => c === header);
  if (!known) throw new AuthError('unknown_client', 401, UNKNOWN_CLIENT_MESSAGE);
  return { channel: 'agent', clientApp: known };
}

export function devIdentity(personaKey: string | undefined, clientHeader?: string): Identity {
  // The client first: an unknown client is refused whoever it claims to sign in as.
  const client = devClient(clientHeader);
  if (!personaKey) {
    throw new AuthError('missing_token', 401, 'AUTH_MODE=dev: send the x-dev-user header');
  }
  const index = PERSONA_DEFS.findIndex((p) => p.key === personaKey);
  const def = PERSONA_DEFS[index];
  if (!def) {
    throw new AuthError('unknown_persona', 401, `AUTH_MODE=dev: unknown persona "${personaKey}"`);
  }
  return {
    oid: personaOid(index),
    // Placeholder profile: a seeded database keeps its own (faker) names for these oids.
    upn: `${def.key}@dev.example.com`,
    displayName: `Dev ${def.key}`,
    email: `${def.key}@dev.example.com`,
    roles: [...def.roles],
    dev: { personaKey: def.key, scope: def.scope },
    client,
  };
}
