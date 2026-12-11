import { MeResponse } from '@ccq/contracts';
import { PERMISSIONS, permissionsForActor, type Permission } from '@ccq/domain';
import type { FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

import type { IdentityService } from '../../auth/directory';
import type { AppConfig } from '../../config';
import { requireActor } from '../../plugins/auth';

/**
 * MCP-06: the permissions the routes open to assistants require (`agentAllowed`), from the API's own
 * route list. `authenticated` is not a permission, so `GET /me` adds nothing.
 */
export function agentRoutePermissions(app: Pick<FastifyInstance, 'apiRoutes'>): Permission[] {
  const out = new Set<Permission>();
  for (const route of app.apiRoutes) {
    if (route.agentAllowed !== true) continue;
    const p = route.permission;
    if ((PERMISSIONS as readonly string[]).includes(p)) out.add(p as Permission);
  }
  return [...out];
}

export const meRoutes: FastifyPluginAsyncZod<{
  config: AppConfig;
  identity: IdentityService;
}> = async (app, { config, identity }) => {
  // Read once, at the first request: every route is registered by then.
  let agentPermissions: Permission[] | undefined;

  app.get(
    '/me',
    {
      config: { permission: 'authenticated', agentAllowed: true },
      schema: {
        tags: ['auth'],
        summary:
          "The signed-in user, roles, permissions, data scope and feature flags, and whether the request is the web app's or an AI assistant's",
        security: [{ bearerAuth: [] }],
        response: { 200: MeResponse },
      },
    },
    async (req) => {
      const actor = requireActor(req);
      const user = req.currentUser!;
      agentPermissions ??= agentRoutePermissions(app);
      const body: MeResponse = {
        user: { id: user.userId, displayName: user.displayName, upn: user.upn, email: user.email },
        // The user's roles, for an assistant's request too (it acts as the user).
        roles: [...actor.roles],
        // MCP-06: a person's request lists every permission the roles hold, as before; an assistant's
        // only what it can use (the open routes' permissions and the reads behind them).
        permissions: permissionsForActor(actor, agentPermissions),
        client: { channel: actor.channel, clientApp: actor.clientApp },
        scope:
          actor.scope.type === 'region' || actor.scope.type === 'account_list'
            ? { type: actor.scope.type, values: [...actor.scope.values] }
            : { type: actor.scope.type },
        featureFlags: await identity.featureFlags(),
        uiPreferences: await identity.uiPreferences(user.userId),
        authMode: config.AUTH_MODE,
        ...(user.devPersona ? { devPersona: user.devPersona } : {}),
      };
      return body;
    },
  );
};
