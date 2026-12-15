import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  HANDOFF_ROLES,
  holdsPermission,
  PERMISSION_MATRIX,
  PERMISSIONS,
  permissionsForRoles,
  ROLES,
  type Permission,
} from '@ccq/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  OUTSIDE_API_ROUTES,
  renderRouteInventory,
  SERVICE_CHECKED_PERMISSIONS,
} from '../../../test/permissions/inventory';
import { ROUTE_REGISTRY } from '../../../test/permissions/registry';
import { buildApp } from '../../app';
import { entraTestEnv, testKeys } from '../../auth/test-jwt';
import { fakeDb, testConfig } from '../../test-utils';

/**
 * B-21 static layer of the permission-matrix suite (no database; runs with `pnpm test`).
 * Every route Fastify registers under /api must be in the registry with the permission it declares,
 * that permission must exist in the matrix and be held by at least one role, and the routes that need
 * no matrix permission (public, any signed-in role) must say why. The integration layer
 * (`test/permissions/matrix.int.test.ts`) then sends every route as every role.
 */
const INVENTORY = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../docs/security/route-inventory.md',
);

let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => {
  app = await buildApp(testConfig(), { db: fakeDb() });
  await app.ready();
});
afterAll(async () => {
  await app.close();
});

const isMatrixPermission = (p: string): p is Permission =>
  (PERMISSIONS as readonly string[]).includes(p);

describe('route registry (static)', () => {
  it('matches the routes Fastify registers, with the permission each declares', () => {
    const registered = app.apiRoutes.map((r) => `${r.method} ${r.url} ${r.permission}`).sort();
    const listed = ROUTE_REGISTRY.map((r) => `${r.method} ${r.route} ${r.permission}`).sort();
    expect(listed).toEqual(registered);
  });

  it('marks the routes open to AI assistants exactly as the routes do (MCP-01)', () => {
    const open = (method: string, route: string, agentAllowed: true | undefined) =>
      `${method} ${route} ${agentAllowed === true ? 'agent' : '-'}`;
    expect(ROUTE_REGISTRY.map((r) => open(r.method, r.route, r.agentAllowed)).sort()).toEqual(
      app.apiRoutes.map((r) => open(r.method, r.url, r.agentAllowed)).sort(),
    );
  });

  it('opens exactly the reviewed routes to AI assistants (MCP-01, rule 9)', () => {
    // The plan's tools plus GET /me. Opening a route to assistants is a security decision: change this
    // list in the same PR, and never for a route that submits, discards or decides.
    expect(
      ROUTE_REGISTRY.filter((r) => r.agentAllowed)
        .map((r) => `${r.method} ${r.route}`)
        .sort(),
    ).toEqual(
      [
        'GET /api/v1/me',
        'GET /api/v1/config/public',
        'GET /api/v1/salesforce/opportunities',
        'GET /api/v1/salesforce/opportunities/:id',
        'POST /api/v1/quotes/drafts',
        'GET /api/v1/quotes/drafts/:id',
        'PATCH /api/v1/quotes/drafts/:id',
        'POST /api/v1/quotes/drafts/:id/attachments',
        'GET /api/v1/quotes/drafts/:id/attachments',
        'GET /api/v1/quotes/:quoteNumber',
      ].sort(),
    );
  });

  it('lists each route once', () => {
    const keys = ROUTE_REGISTRY.map((r) => `${r.method} ${r.route}`);
    expect(keys.length).toBe(new Set(keys).size);
  });

  it('gates every route with a matrix permission that some role holds, or says why not', () => {
    const problems: string[] = [];
    for (const r of ROUTE_REGISTRY) {
      const id = `${r.method} ${r.route}`;
      if (r.permission === 'public' || r.permission === 'authenticated') {
        if (!r.reason?.trim()) problems.push(`${id}: ${r.permission} without a reason`);
        continue;
      }
      if (!isMatrixPermission(r.permission)) {
        problems.push(`${id}: unknown permission ${String(r.permission)}`);
        continue;
      }
      if (Object.keys(PERMISSION_MATRIX[r.permission]).length === 0) {
        problems.push(`${id}: no role holds ${r.permission}`);
      }
      if (r.requires && !isMatrixPermission(r.requires)) {
        problems.push(`${id}: requires unknown permission ${String(r.requires)}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('keeps the intentionally public routes to the reviewed allow-list', () => {
    // Adding a public route is a security decision: change this list in the same PR, with a reason
    // in the registry.
    expect(
      ROUTE_REGISTRY.filter((r) => r.permission === 'public')
        .map((r) => `${r.method} ${r.route}`)
        .sort(),
    ).toEqual(['GET /api/v1/auth/config', 'GET /api/v1/files/local', 'GET /api/v1/health']);
  });

  it('fills every path parameter of the sample request', () => {
    const problems: string[] = [];
    for (const r of ROUTE_REGISTRY) {
      const target = (r.url ?? r.route).split('?')[0]!;
      const pattern = new RegExp(`^${r.route.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
      if (target.includes(':') || !pattern.test(target)) {
        problems.push(`${r.method} ${r.route}: sample url ${r.url ?? '(none)'}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('permission matrix (static)', () => {
  it('grants only known roles', () => {
    for (const p of PERMISSIONS) {
      for (const role of Object.keys(PERMISSION_MATRIX[p])) expect(ROLES).toContain(role);
    }
  });

  it('enforces every permission somewhere: as a route gate, or in a named service check', () => {
    const declared = new Set<string>(
      ROUTE_REGISTRY.flatMap((r) => [r.permission, ...(r.requires ? [r.requires] : [])]),
    );
    const unused = PERMISSIONS.filter((p) => !declared.has(p)).sort();
    expect(unused).toEqual(Object.keys(SERVICE_CHECKED_PERMISSIONS).sort());
  });
});

describe.each(HANDOFF_ROLES)('%s (a hand-off role, FB-35): reads only', (role) => {
  // FB-36 (reviewed 2026-12-02): the NPI hand-off lead assigns the NPI project engineer, a CSR lead the
  // CSR, each on its own route (stage-qualified, switched by an app setting).
  // FB-39 (N1203-13, provisional): the NPI hand-off lead also sets the promise date, on its own route.
  const FB36: Partial<Record<string, { permission: string; route: string }[]>> = {
    NpiLead: [
      {
        permission: 'handoff.review',
        route: 'PUT /api/v1/quotes/:quoteNumber/handoff/npi-engineer',
      },
      {
        permission: 'handoff.promiseDate',
        route: 'PUT /api/v1/quotes/:quoteNumber/handoff/promise-date',
      },
    ],
    CsrLead: [
      {
        permission: 'handoff.assignCsr',
        route: 'PUT /api/v1/quotes/:quoteNumber/handoff/csr',
      },
    ],
  };
  const own = FB36[role] ?? [];
  // The hand-off roles (PostAward, the NPI project engineer (post-award); NpiLead; CsrLead; Csr) read a
  // quote from the award on, so pin what they reach: a new grant fails here until it is reviewed. RLS
  // limits their quotes to Commit & Hand Off and Closed – Won (packages/db/test/fb35-migration).
  // FB-20 (reviewed 2026-11-16): offer.read, the offer letters of a quote they read (read-only).
  const READS = ['offer.read', 'quote.read', 'quote.read.commercialFields'];
  const HELD = [...READS, ...own.map((o) => o.permission)].sort();
  // FB-42 (N1204-11): roi.read, the payback model of a quote they read, checked in the service by file
  // kind (no route declares it as its gate).
  const SERVICE_READS = ['roi.read'];

  it('holds the read permissions and nothing else (FB-36: and its own assignment)', () => {
    expect([...permissionsForRoles([role])].sort()).toEqual([...HELD, ...SERVICE_READS].sort());
  });

  it('passes only route gates that are quote reads', () => {
    const actor = { roles: [role] };
    const passes = (p: string | undefined) =>
      isMatrixPermission(p ?? '') && holdsPermission(actor, p as Permission);
    const gates = ROUTE_REGISTRY.filter(
      (r) => passes(r.permission) && (!r.requires || passes(r.requires)),
    ).map((r) => r.permission);
    expect([...new Set(gates)].sort()).toEqual(HELD);
    const writes = ROUTE_REGISTRY.filter(
      (r) => r.method !== 'GET' && passes(r.permission) && (!r.requires || passes(r.requires)),
    ).map((r) => `${r.method} ${r.route}`);
    // Actions behind the `quote.read` floor: the service checks the action's own grant on the quote
    // (a comment is open to anyone who can read the quote).
    expect(writes.sort()).toEqual(
      [
        'DELETE /api/v1/attachments/:id',
        'POST /api/v1/overrides/:id/revert',
        'POST /api/v1/quotes/:quoteNumber/assignment',
        // FB-40: reading a workbook again needs its kind's upload grant (or config.manage).
        'POST /api/v1/quotes/:quoteNumber/attachments/:id/model-summary/read-again',
        'POST /api/v1/quotes/:quoteNumber/comments',
        'POST /api/v1/quotes/:quoteNumber/gates/:gateKey/decisions',
        'POST /api/v1/quotes/:quoteNumber/terms/exception/decision',
        // FB-57: "I need more time" needs the move on the quote or the stage's lead role; a hand-off role
        // never has either in a budgeted stage (Intake to Final Review), so the service refuses it.
        'POST /api/v1/quotes/:quoteNumber/time-notes',
        ...own.map((o) => o.route),
      ].sort(),
    );
  });
});

describe('route inventory (docs/security/route-inventory.md)', () => {
  it('lists exactly the routes outside /api the hosted MCP plugin registers (MCP-07)', async () => {
    const keys = await testKeys();
    const entra = await buildApp(testConfig({ ...entraTestEnv }), {
      db: fakeDb(),
      entraKeySet: keys.keySet,
    });
    try {
      await entra.ready();
      const listed = OUTSIDE_API_ROUTES.map((r) => `${r.method} ${r.route}`).sort();
      expect(entra.mcpRoutes.map((r) => `${r.method} ${r.url}`).sort()).toEqual(listed);
      for (const r of OUTSIDE_API_ROUTES) {
        expect(entra.hasRoute({ method: r.method, url: r.route }), r.route).toBe(true);
      }
      // None of them is an API route, and none is in the /api table.
      expect(ROUTE_REGISTRY.some((r) => !r.route.startsWith('/api/'))).toBe(false);
    } finally {
      await entra.close();
    }
    // AUTH_MODE=dev (this file's app) has none of them.
    expect(app.hasDecorator('mcpRoutes')).toBe(false);
  });

  it('is up to date', () => {
    const expected = renderRouteInventory(ROUTE_REGISTRY);
    if (process.env.UPDATE_ROUTE_INVENTORY === '1') {
      mkdirSync(dirname(INVENTORY), { recursive: true });
      writeFileSync(INVENTORY, expected);
    }
    let actual = '';
    try {
      actual = readFileSync(INVENTORY, 'utf8');
    } catch {
      // missing: fails below
    }
    expect(
      actual,
      'Stale route inventory: UPDATE_ROUTE_INVENTORY=1 pnpm --filter @ccq/api test routeMatrix',
    ).toBe(expected);
  });
});
