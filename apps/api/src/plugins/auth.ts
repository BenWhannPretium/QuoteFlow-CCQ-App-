import { DEV_CLIENT_HEADER, DEV_USER_HEADER } from '@ccq/contracts';
import {
  asUserId,
  assertHoldsPermission,
  isAgent,
  PERMISSIONS,
  type Actor,
  type Permission,
} from '@ccq/domain';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

import type { AppConfig } from '../config';
import { problem, sendProblem } from './problem-json';
import { devIdentity } from '../auth/dev';
import type { IdentityService, ProvisionedUser } from '../auth/directory';
import type { EntraVerifier } from '../auth/entra';
import { AuthError, assertHasRole, type Identity } from '../auth/identity';
import { clientIp } from '../clientIp';

/** A route's permission: a matrix permission, or any signed-in user with a CCQ role. */
export type RoutePermission = Permission | 'authenticated';

export interface CurrentUser extends ProvisionedUser {
  /** AUTH_MODE=dev persona key. */
  devPersona?: string;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Required on every /api route unless `public: true`. Checked before the handler runs. */
    permission?: RoutePermission;
    /** No authentication at all (health, auth config). */
    public?: boolean;
    /**
     * MCP-01 (plan P0-3): an AI assistant's request (`actor.channel === 'agent'`) may reach this route.
     * Default deny: every other non-public route answers an assistant 403 `agent_not_allowed`, so a
     * route added later is closed to assistants until someone opens it on purpose. Only narrows: the
     * route's permission still applies. Never on a route that submits, discards or decides (rule 9).
     */
    agentAllowed?: true;
  }
  interface FastifyInstance {
    /** Every /api route and its declaration (for the permission-matrix coverage test). */
    apiRoutes: readonly ApiRouteDeclaration[];
  }
  interface FastifyRequest {
    /** Set on every authenticated request; null on public routes. Use `requireActor(req)`. */
    actor: Actor | null;
    currentUser: CurrentUser | null;
  }
}

export interface ApiRouteDeclaration {
  method: string;
  url: string;
  permission: RoutePermission | 'public';
  /** MCP-01: the route is open to AI assistants' requests. */
  agentAllowed?: true;
}

/** MCP-01: the 403 an assistant's request gets on a route not open to assistants. */
export const AGENT_NOT_ALLOWED = {
  code: 'agent_not_allowed',
  detail: "An assistant can't do this; open QuoteFlow to do it yourself",
} as const;

const isApiRoute = (url: string) => url === '/api' || url.startsWith('/api/');

/** Why a route's declaration is invalid, or null if it is fine. Exported for tests. */
export function routeDeclarationProblem(
  url: string,
  config: { permission?: unknown; public?: unknown; agentAllowed?: unknown } | undefined,
): string | null {
  if (!isApiRoute(url)) return null; // swagger UI and the SPA: no data, served by plugins
  const permission = config?.permission;
  const isPublic = config?.public === true;
  const agentAllowed = config?.agentAllowed;
  if (agentAllowed !== undefined && agentAllowed !== true)
    return 'declares agentAllowed other than true';
  if (isPublic && permission !== undefined) return 'declares both public and a permission';
  // A public route needs no identity, so it answers an assistant as it answers anyone.
  if (isPublic && agentAllowed) return 'declares agentAllowed on a public route';
  if (isPublic) return null;
  if (permission === undefined) return 'declares neither a permission nor public: true';
  if (permission !== 'authenticated' && !(PERMISSIONS as readonly unknown[]).includes(permission)) {
    return `declares unknown permission ${JSON.stringify(permission)}`;
  }
  return null;
}

export interface AuthPluginOptions {
  config: AppConfig;
  identity: IdentityService;
  /** Required when AUTH_MODE=entra. */
  verifyToken?: EntraVerifier;
}

function bearerToken(req: FastifyRequest): string {
  const header = req.headers.authorization;
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  if (!match?.[1]) throw new AuthError('missing_token', 401, 'Sign in required (no bearer token)');
  return match[1];
}

/**
 * Authentication (Entra JWT or dev persona), user provisioning, `req.actor`, and the route-level
 * permission check. Boot fails if any /api route lacks a permission declaration.
 */
export const authPlugin = fp(
  (app: FastifyInstance, opts: AuthPluginOptions) => {
    const { config, identity } = opts;

    let authenticate: (req: FastifyRequest) => Promise<Identity>;
    if (config.AUTH_MODE === 'dev') {
      const header = (req: FastifyRequest, name: string) => {
        const raw = req.headers[name];
        return Array.isArray(raw) ? raw[0] : raw;
      };
      authenticate = (req) =>
        Promise.resolve(
          assertHasRole(
            // MCP-01: x-dev-client names the client app (dev only; Entra reads the token's azp).
            devIdentity(header(req, DEV_USER_HEADER), header(req, DEV_CLIENT_HEADER)),
          ),
        );
    } else {
      const verify = opts.verifyToken;
      if (!verify) throw new Error('authPlugin: verifyToken is required when AUTH_MODE=entra');
      authenticate = (req) => verify(bearerToken(req));
    }

    // B-21: the rate limit runs on preHandler (it needs req.actor), which a rejected sign-in never
    // reaches. Count those here, per client address, against the same budget.
    const authFailureLimit = app.hasDecorator('createRateLimit')
      ? app.createRateLimit({ keyGenerator: (req) => `auth-fail:${clientIp(req)}` })
      : null;

    app.decorateRequest('actor', null);
    app.decorateRequest('currentUser', null);

    const undeclared: string[] = [];
    const apiRoutes: ApiRouteDeclaration[] = [];
    app.decorate('apiRoutes', apiRoutes);
    app.addHook('onRoute', (route) => {
      const why = routeDeclarationProblem(route.url, route.config);
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      if (why) undeclared.push(`${methods.join(',')} ${route.url} ${why}`);
      else if (isApiRoute(route.url)) {
        for (const method of methods) {
          if (method === 'HEAD') continue; // auto-generated for GET
          apiRoutes.push({
            method,
            url: route.url,
            permission: route.config?.public ? 'public' : route.config!.permission!,
            ...(route.config?.agentAllowed ? { agentAllowed: true as const } : {}),
          });
        }
      }
    });
    app.addHook('onReady', async () => {
      if (undeclared.length > 0) {
        throw new Error(
          `Every /api route must declare config.permission or config.public:\n  ${undeclared.join('\n  ')}`,
        );
      }
    });

    app.addHook('onRequest', async (req, reply) => {
      const routeConfig = req.routeOptions.config;
      // 404s (no matched route), public routes and non-API plugin routes need no identity. MCP-01: so
      // they answer an assistant exactly as they answer anyone; keep the agent check below this return.
      if (!req.routeOptions.url || routeConfig.public || !routeConfig.permission) return;

      let user: ProvisionedUser;
      let personaKey: string | undefined;
      let client: Identity['client'];
      try {
        const who = await authenticate(req);
        personaKey = who.dev?.personaKey;
        client = who.client;
        user = await identity.resolve(who, {
          ip: clientIp(req),
          userAgent: req.headers['user-agent'],
          requestId: req.id,
        });
      } catch (err) {
        if (!(err instanceof AuthError)) throw err;
        const limit = await authFailureLimit?.(req);
        if (limit && !limit.isAllowed && limit.isExceeded) {
          void reply.header('retry-after', Math.ceil(limit.ttl / 1000));
          return sendProblem(
            reply,
            problem(429, req, { detail: 'Too many rejected requests; try again shortly' }),
          );
        }
        if (err.status === 401) {
          void reply.header(
            'www-authenticate',
            `Bearer realm="QuoteFlow", error="${err.reason === 'missing_token' ? 'invalid_request' : 'invalid_token'}"`,
          );
        }
        return sendProblem(
          reply,
          problem(err.status, req, {
            title: err.status === 401 ? 'Unauthorized' : 'Forbidden',
            detail: err.message,
            code: err.reason,
          }),
        );
      }

      req.actor = {
        userId: asUserId(user.userId),
        roles: user.roles,
        scope: user.scope,
        channel: client.channel,
        clientApp: client.clientApp,
      };
      req.currentUser = personaKey ? { ...user, devPersona: personaKey } : user;

      // MCP-01 (plan P0-3, rule 9): an AI assistant reaches only the routes open to assistants. Before the
      // permission check, so the answer is the same whatever the user's roles. Decided by the identity
      // (actor.channel), never by the route the request came in on.
      if (isAgent(req.actor) && routeConfig.agentAllowed !== true) {
        return sendProblem(
          reply,
          problem(403, req, {
            title: 'Forbidden',
            detail: AGENT_NOT_ALLOWED.detail,
            code: AGENT_NOT_ALLOWED.code,
          }),
        );
      }

      // Route-level: does any role hold the permission? Resource checks (own / assigned / scope)
      // happen in services with assertCan(actor, permission, resource).
      if (routeConfig.permission !== 'authenticated') {
        assertHoldsPermission(req.actor, routeConfig.permission);
      }
    });
  },
  { name: 'auth', dependencies: ['problem-json'] },
);

/** The authenticated actor. Throws if called on a public route (a programming error). */
export function requireActor(req: FastifyRequest): Actor {
  if (!req.actor) throw new Error('requireActor: route is public or auth did not run');
  return req.actor;
}
