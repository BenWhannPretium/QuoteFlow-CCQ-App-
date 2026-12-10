import { PERMISSION_MATRIX, type Grant, type Permission, type Role } from '@ccq/domain';

import type { RegisteredRoute } from './registry';

/**
 * Permissions no route declares as its gate: the route's gate is a broader floor (usually
 * `quote.read`) and the service checks these against the quote with `assertCan`. Each names the
 * per-feature integration test that proves the allowed and denied roles. The static matrix test
 * fails if a permission is neither declared by a route nor listed here.
 */
export const SERVICE_CHECKED_PERMISSIONS: Partial<Record<Permission, string>> = {
  'gate.G1.decide':
    'POST /quotes/:quoteNumber/gates/G1/decisions (floor quote.read): gates.int.test.ts',
  'gate.G4.decide':
    'POST /quotes/:quoteNumber/gates/G4/decisions (floor quote.read): final-review.int.test.ts',
  'gate.G6.decide':
    'POST /quotes/:quoteNumber/gates/G6/decisions (floor quote.read): outcome.int.test.ts',
  'outcome.assignOwner':
    'G5 decision closureOwnerId other than the KAM (floor quote.read): outcome.int.test.ts',
  'override.revert': 'POST /overrides/:id/revert (floor quote.read): overrides.int.test.ts',
  'attachment.removeAny': 'DELETE /attachments/:id (floor quote.read): attachments.int.test.ts',
  // FB-31 (N19-07): who decides depends on the request's tier of terms_exception_routes.
  'terms.exception.decide':
    'POST /quotes/:quoteNumber/terms/exception/decision, a request in its tier (floor quote.read): terms-fb31.int.test.ts',
  'terms.exception.decide.senior':
    'POST /quotes/:quoteNumber/terms/exception/decision, a request in its tier (floor quote.read): terms-fb31.int.test.ts',
  // FB-42 (N1204-11): the payback model file and its summary, by kind (policy/attachment-access.ts).
  'roi.read':
    'GET /quotes/:quoteNumber/model-summaries, GET /quotes/:quoteNumber/attachments and GET /attachments/:id/download, the roi_model kind (floor quote.read): quoting-steps.int.test.ts',
};

/**
 * MCP-07: the routes outside `/api` that are not the SPA or the dev-only API docs: the hosted MCP route and
 * its metadata, registered only under AUTH_MODE=entra. `routeMatrix.test.ts` checks the plugin registers
 * exactly these.
 */
export const OUTSIDE_API_ROUTES: readonly {
  method: string;
  route: string;
  access: string;
  notes: string;
}[] = [
  {
    method: 'GET',
    route: '/.well-known/oauth-protected-resource',
    access: 'anyone (no sign-in)',
    notes:
      'RFC 9728 metadata for `/mcp` (`resource`, one authorization server, `scopes_supported`)',
  },
  {
    method: 'GET',
    route: '/.well-known/oauth-protected-resource/mcp',
    access: 'anyone (no sign-in)',
    notes: 'the same body as the path above',
  },
  {
    method: 'POST',
    route: '/mcp',
    access:
      'sign-in by `signInRequest` (the `/api` sign-in); assistants only (a web app token: 403 `mcp_assistants_only`)',
    notes:
      "no permission of its own: it is not an API route (a departure from rule 1's per-route permission, `01` §3.5); each tool reaches only the `/api/v1` routes marked ✔ above, with the caller's own token, so every authorization decision is still the route's. 401 with `resource_metadata` on any refused sign-in; per-user limit `MCP_RATE_LIMIT_MAX`; one `tool_call` audit row per tool call or prompt read",
  },
  {
    method: 'GET',
    route: '/mcp',
    access: 'anyone',
    notes: '405, `Allow: POST` (stateless: no event stream)',
  },
  {
    method: 'DELETE',
    route: '/mcp',
    access: 'anyone',
    notes: '405, `Allow: POST` (stateless: no session)',
  },
];

const describeGrant = (role: Role, grant: Grant): string => {
  if (grant === true) return role;
  switch (grant.kind) {
    case 'own':
      return `${role} (own)`;
    case 'assigned':
      return `${role} (assigned)`;
    case 'assignedScheduler':
      return `${role} (assigned as scheduler)`;
    case 'assignedPricer':
      return `${role} (assigned as pricer)`;
    case 'fields':
      return `${role} (${grant.fields.join(', ')})`;
    case 'stages':
      return `${role} (${grant.stageKeys.join(', ')})`;
  }
};

/** Who passes the route-level gate, as the inventory prints it. */
export function gateHolders(r: RegisteredRoute): string {
  if (r.permission === 'public') return 'anyone (no sign-in)';
  if (r.permission === 'authenticated') return 'any signed-in CCQ role';
  const grants = PERMISSION_MATRIX[r.permission];
  const required = r.requires ? PERMISSION_MATRIX[r.requires] : undefined;
  const holders = (Object.entries(grants) as [Role, Grant][])
    .filter(([role]) => !required || required[role] !== undefined)
    .map(([role, grant]) => describeGrant(role, grant));
  return holders.join(', ');
}

const cell = (s: string) => s.replace(/\|/g, '\\|');

/** MCP-01: the inventory's Assistants column. */
const assistants = (r: RegisteredRoute) =>
  r.permission === 'public' ? 'public' : r.agentAllowed ? '✔' : '';

/** `docs/security/route-inventory.md`, generated from the registry and the permission matrix. */
export function renderRouteInventory(routes: readonly RegisteredRoute[]): string {
  const sorted = [...routes].sort(
    (a, b) => a.route.localeCompare(b.route) || a.method.localeCompare(b.method),
  );
  const counts = {
    total: routes.length,
    public: routes.filter((r) => r.permission === 'public').length,
    authenticated: routes.filter((r) => r.permission === 'authenticated').length,
  };
  const lines = [
    '# API route inventory',
    '',
    '> Generated from `apps/api/test/permissions/registry.ts` and `packages/domain/src/policy/matrix.ts`.',
    '> **Do not edit by hand.** Regenerate with `UPDATE_ROUTE_INVENTORY=1 pnpm --filter @ccq/api test routeMatrix`.',
    '> `routeMatrix.test.ts` fails if this file is stale, and `test/permissions/matrix.int.test.ts` sends',
    '> every route below as every role (allowed: not 401/403; denied: 403 problem+json) and anonymously (401).',
    '',
    `${counts.total} routes: ${counts.public} public, ${counts.authenticated} for any signed-in role, ` +
      `${counts.total - counts.public - counts.authenticated} gated by a matrix permission.`,
    '',
    'Qualified grants (own, assigned, fields, stages) pass the route gate; the service then checks the',
    'quote with `assertCan`, and Postgres RLS enforces the data scope as the second layer.',
    '',
    "MCP-01: **Assistants** marks the routes an AI assistant's request may reach (✔). Every other route",
    'that needs sign-in answers it 403 `agent_not_allowed`; public routes answer it as they answer anyone.',
    '`test/mcp01-agent.int.test.ts` sends every route below as an assistant, through both sign-in paths.',
    '',
    '| Method | Route | Permission | Passes the gate | Assistants | Notes |',
    '| --- | --- | --- | --- | --- | --- |',
    ...sorted.map((r) => {
      const notes = [r.requires ? `also requires \`${r.requires}\`` : '', r.reason ?? '']
        .filter(Boolean)
        .join('; ');
      return `| ${r.method} | \`${r.route}\` | \`${r.permission}\` | ${cell(gateHolders(r))} | ${assistants(r)} | ${cell(notes)} |`;
    }),
    '',
    '## Permissions checked in services',
    '',
    'These matrix permissions are not a route gate; the service checks them against the resource.',
    '',
    '| Permission | Holders | Where, and the test that proves it |',
    '| --- | --- | --- |',
    ...(Object.entries(SERVICE_CHECKED_PERMISSIONS) as [Permission, string][]).map(
      ([p, where]) =>
        `| \`${p}\` | ${cell(
          (Object.entries(PERMISSION_MATRIX[p]) as [Role, Grant][])
            .map(([role, g]) => describeGrant(role, g))
            .join(', '),
        )} | ${cell(where)} |`,
    ),
    '',
    '## Routes outside `/api`',
    '',
    "MCP-07: the hosted MCP route for AI assistants (Claude's custom connector) and its OAuth metadata,",
    'registered only under `AUTH_MODE=entra` (with `ENTRA_MCP_CLIENT_IDS` empty, every token is refused).',
    '`src/mcp/plugin.test.ts` and `test/mcp07-hosted-route.int.test.ts` prove each row. The SPA fallback',
    '(production) never answers for them: an unregistered `/.well-known/…` path, `/mcp/` or anything under',
    '`/mcp/` is a 404 problem+json, not `index.html` (`isMachinePath`, `plugins/problem-json.ts`).',
    '',
    '| Method | Route | Who may call it | Notes |',
    '| --- | --- | --- | --- |',
    ...OUTSIDE_API_ROUTES.map(
      (r) => `| ${r.method} | \`${r.route}\` | ${cell(r.access)} | ${cell(r.notes)} |`,
    ),
    '',
  ];
  return lines.join('\n');
}
