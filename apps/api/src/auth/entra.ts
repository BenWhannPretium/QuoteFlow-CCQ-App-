import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';

import {
  AuthError,
  UNKNOWN_CLIENT_MESSAGE,
  WEB_CLIENT,
  assertHasRole,
  rolesFromClaim,
  type Identity,
  type IdentityClient,
} from './identity';

export interface EntraVerifierOptions {
  tenantId: string;
  /** Accepted `aud` values: the App ID URI (api://…) and, for v2 tokens, the API client id. */
  audiences: string[];
  /** Delegated scope that must appear in `scp`. */
  requiredScope: string;
  /** App-role prefix this environment honours (ENTRA_ROLE_PREFIX). Defaults to `CCQ.` (prod). */
  rolePrefix?: string;
  /** Seconds of clock skew allowed on exp/nbf. */
  clockToleranceSeconds?: number;
  /** Signing keys. Defaults to the tenant's JWKS; tests pass a local key set. */
  keySet?: JWTVerifyGetKey;
  /**
   * MCP-01: the web app's client id (ENTRA_SPA_CLIENT_ID). A token whose `azp` is this id is a web
   * request.
   */
  spaClientId: string;
  /**
   * MCP-01: the AI assistants' client ids (ENTRA_MCP_CLIENT_IDS, empty by default). A token whose `azp`
   * is one of them is an agent request on every route. Any other `azp`, or none, is refused.
   */
  mcpClientIds: readonly string[];
}

export const entraIssuer = (tenantId: string) =>
  `https://login.microsoftonline.com/${tenantId}/v2.0`;
export const entraJwksUrl = (tenantId: string) =>
  new URL(`https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`);

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/**
 * MCP-01: which client app the token was issued to. v2 access tokens carry it as `azp` (the API accepts
 * only v2 tokens: the issuer check). The web app's id: web. A listed assistant's id: agent. Anything
 * else, or no `azp` (an Azure CLI token, any other consented client): 401 `unknown_client`.
 */
export function clientFromAzp(
  azp: unknown,
  spaClientId: string,
  mcpClientIds: readonly string[],
): IdentityClient {
  const id = str(azp);
  if (id !== undefined && id === spaClientId) return WEB_CLIENT;
  if (id !== undefined && mcpClientIds.includes(id)) return { channel: 'agent', clientApp: id };
  throw new AuthError('unknown_client', 401, UNKNOWN_CLIENT_MESSAGE);
}

function identityFromPayload(
  payload: JWTPayload,
  opts: Pick<EntraVerifierOptions, 'requiredScope' | 'rolePrefix' | 'spaClientId' | 'mcpClientIds'>,
): Identity {
  // The client first: a token from an app QuoteFlow does not accept is refused whatever it carries.
  const client = clientFromAzp(payload.azp, opts.spaClientId, opts.mcpClientIds);
  const { requiredScope, rolePrefix } = opts;
  const scopes = (str(payload.scp) ?? '').split(' ');
  if (!scopes.includes(requiredScope)) {
    throw new AuthError('invalid_token', 401, `Token is missing the ${requiredScope} scope`);
  }
  const oid = str(payload.oid);
  if (!oid) throw new AuthError('invalid_token', 401, 'Token has no oid claim');
  const upn = str(payload.preferred_username) ?? str(payload.upn) ?? oid;
  const email = str(payload.email) ?? (upn.includes('@') ? upn : null);
  return assertHasRole({
    oid,
    upn,
    displayName: str(payload.name) ?? upn,
    email,
    roles: rolesFromClaim(payload.roles, rolePrefix),
    client,
  });
}

/**
 * Validates an Entra v2 access token for the QuoteFlow API: signature (tenant JWKS), issuer,
 * audience, exp/nbf (60 s tolerance), the client app (`azp`: the web app or a listed assistant, MCP-01)
 * and the `access_as_user` scope. Returns the caller's identity; throws AuthError (401 invalid or
 * unknown client, 403 no CCQ role).
 */
export function createEntraVerifier(opts: EntraVerifierOptions) {
  const keySet = opts.keySet ?? createRemoteJWKSet(entraJwksUrl(opts.tenantId));
  const issuer = entraIssuer(opts.tenantId);

  return async function verify(token: string): Promise<Identity> {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, keySet, {
        issuer,
        audience: opts.audiences,
        algorithms: ['RS256'],
        clockTolerance: opts.clockToleranceSeconds ?? 60,
        requiredClaims: ['exp', 'oid'],
      }));
    } catch (err) {
      const detail =
        err instanceof errors.JWTExpired
          ? 'Token has expired'
          : err instanceof errors.JWTClaimValidationFailed
            ? `Token ${err.claim} claim is invalid`
            : 'Token is invalid';
      throw new AuthError('invalid_token', 401, detail);
    }
    return identityFromPayload(payload, opts);
  };
}

export type EntraVerifier = ReturnType<typeof createEntraVerifier>;
