import { readFileSync } from 'node:fs';

import { HANDOFF_ROLES, PERMISSION_MATRIX } from '@ccq/domain';
import type { Scope } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { as, asPersona, persona, pgError, raw, testDb } from './helpers';
import type { Tx } from '../src/client';
import { uuidv7 } from '../src/ids';

/**
 * FB-35 (0061, N1201-13, provisional): the hand-off roles end to end in the database.
 *
 * - The hand-written half of the migration re-run in a rolled-back transaction against the state an
 *   environment had before it (the schema half ran in the global setup, with the seed): the new roles'
 *   permission rows, PostAward's two rows widened to Commit & Hand Off, a re-run, and an approved or
 *   Admin-edited row left alone.
 * - The widened role CHECK lists.
 * - Row-level security: the NPI hand-off lead, a CSR lead, a CSR and the NPI project engineer
 *   (post-award, `PostAward`) see a quote in Commit & Hand Off or Closed – Won, whatever their scope,
 *   and none earlier.
 */
const { db } = testDb();
const MIGRATION = readFileSync(
  new URL('../migrations/0061_fb35_handoff_roles.sql', import.meta.url),
  'utf8',
);
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- ── FB-35 (hand-written)'));
const statements = DATA.split('--> statement-breakpoint').filter(
  (s) => s.replace(/--.*$/gm, '').trim() !== '',
);

class Rollback extends Error {}
async function rolledBack(fn: (tx: Tx) => Promise<void>) {
  await db
    .transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    })
    .catch((err: unknown) => {
      if (!(err instanceof Rollback)) throw err;
    });
}
const runMigration = async (tx: Tx) => {
  for (const s of statements) await tx.execute(sql.raw(s));
};
const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) =>
  (await tx.execute(q)) as unknown as T[];

const NEW_ROLES = ['NpiLead', 'CsrLead', 'Csr'] as const;
const OLD = { kind: 'stages', stageKeys: ['AWARDED'] };
const NEW = { kind: 'stages', stageKeys: ['COMMIT_HANDOFF', 'AWARDED'] };

/** The pre-FB-35 state: no rows for the new roles, PostAward reading Closed – Won only. */
async function preFb35(tx: Tx) {
  await tx.execute(sql`DELETE FROM role_permission WHERE role IN ('NpiLead', 'CsrLead', 'Csr')`);
  // FB-42's roi.read (0068) did not exist yet.
  await tx.execute(sql`DELETE FROM role_permission WHERE permission = 'roi.read'`);
  await tx.execute(sql`
    UPDATE role_permission SET qualifier = ${JSON.stringify(OLD)}::jsonb, version = 1, approved_at = null
    WHERE role = 'PostAward' AND permission IN ('quote.read', 'offer.read')`);
}

async function handoffGrants(tx: Tx) {
  return rows<{ g: string; qualifier: unknown; provisional: boolean }>(
    tx,
    sql`SELECT role || ':' || permission AS g, qualifier, provisional FROM role_permission
        WHERE role IN ('PostAward', 'NpiLead', 'CsrLead', 'Csr')
        ORDER BY (role || ':' || permission) COLLATE "C"`,
  );
}

/**
 * Permissions a later migration adds for the hand-off roles: FB-36's assignments come from 0062
 * (fb36-migration.int.test.ts), FB-39's promise date from 0064 (fb39-migration.int.test.ts) and FB-42's
 * roi.read from 0068 (fb42-migration.int.test.ts), so 0061 does not insert them.
 */
const LATER_PERMISSIONS = new Set([
  'handoff.review',
  'handoff.assignCsr',
  'handoff.promiseDate',
  'roi.read',
]);
/** The hand-off roles 0061 knew; FB-42's ProductEngineer comes from 0068 (fb42-migration test). */
const FB35_ROLES: readonly string[] = ['PostAward', 'NpiLead', 'CsrLead', 'Csr'];

/**
 * What the policy matrix (the control) holds for the hand-off roles, as role_permission rows.
 * `only0061`: without the permissions later migrations add.
 */
function matrixGrants(only0061 = false) {
  return Object.entries(PERMISSION_MATRIX)
    .filter(([permission]) => !only0061 || !LATER_PERMISSIONS.has(permission))
    .flatMap(([permission, byRole]) =>
      Object.entries(byRole)
        .filter(([role]) => FB35_ROLES.includes(role))
        .map(([role, grant]) => [`${role}:${permission}`, grant === true ? null : grant] as const),
    )
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

async function postAwardQualifier(tx: Tx, permission: string) {
  const [row] = await rows<{ qualifier: unknown }>(
    tx,
    sql`SELECT qualifier FROM role_permission WHERE role = 'PostAward' AND permission = ${permission}`,
  );
  return row!.qualifier;
}

describe('migration 0061 (FB-35 hand-off roles): the data half', () => {
  it('has a hand-written half to re-run', () => {
    expect(statements.length).toBeGreaterThanOrEqual(7);
  });

  it('adds the new roles’ rows and widens PostAward’s; equals the matrix; safe to run twice', async () => {
    await rolledBack(async (tx) => {
      await preFb35(tx);
      expect(await postAwardQualifier(tx, 'quote.read')).toEqual(OLD);
      await runMigration(tx);
      await runMigration(tx); // idempotent
      const grants = await handoffGrants(tx);
      expect(grants.map((r) => [r.g, r.qualifier])).toEqual(matrixGrants(true));
      expect(grants.every((r) => r.provisional)).toBe(true);
      expect(grants.filter((r) => r.g.endsWith(':quote.read')).map((r) => r.qualifier)).toEqual([
        NEW,
        NEW,
        NEW,
        NEW,
      ]);
      // The Fabric companion follows the qualifier (zz_fabric_json, rule 10).
      const [json] = await rows<{ qualifier_json: string }>(
        tx,
        sql`SELECT qualifier_json FROM role_permission WHERE role = 'PostAward' AND permission = 'offer.read'`,
      );
      expect(JSON.parse(json!.qualifier_json)).toEqual(NEW);
    });
  });

  it('leaves a PostAward row the business approved, one an Admin edited, and one already changed', async () => {
    await rolledBack(async (tx) => {
      await preFb35(tx);
      await tx.execute(sql`
        UPDATE role_permission SET approved_at = now()
        WHERE role = 'PostAward' AND permission = 'quote.read'`);
      await tx.execute(sql`
        UPDATE role_permission SET version = 2
        WHERE role = 'PostAward' AND permission = 'offer.read'`);
      await runMigration(tx);
      expect(await postAwardQualifier(tx, 'quote.read')).toEqual(OLD);
      expect(await postAwardQualifier(tx, 'offer.read')).toEqual(OLD);
    });
    await rolledBack(async (tx) => {
      await preFb35(tx);
      const custom = { kind: 'stages', stageKeys: ['CUSTOMER_DECISION', 'AWARDED'] };
      await tx.execute(sql`
        UPDATE role_permission SET qualifier = ${JSON.stringify(custom)}::jsonb
        WHERE role = 'PostAward' AND permission = 'quote.read'`);
      await runMigration(tx);
      expect(await postAwardQualifier(tx, 'quote.read')).toEqual(custom);
      expect(await postAwardQualifier(tx, 'offer.read')).toEqual(NEW);
    });
  });

  it('keeps a new role’s row an Admin already holds (ON CONFLICT DO NOTHING)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`
        UPDATE role_permission SET qualifier = ${JSON.stringify(OLD)}::jsonb, version = 2
        WHERE role = 'Csr' AND permission = 'quote.read'`);
      await runMigration(tx);
      const [row] = await rows<{ qualifier: unknown }>(
        tx,
        sql`SELECT qualifier FROM role_permission WHERE role = 'Csr' AND permission = 'quote.read'`,
      );
      expect(row!.qualifier).toEqual(OLD);
    });
  });

  it('inserts nothing on an empty role_permission (a fresh database: the seed writes the rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`DELETE FROM role_permission`);
      await runMigration(tx);
      expect(await rows(tx, sql`SELECT 1 FROM role_permission`)).toHaveLength(0);
    });
  });

  it('the config seed wrote the same rows on a fresh database', async () => {
    const seeded = await raw<{ g: string; qualifier: unknown }>(
      db as never,
      sql`SELECT role || ':' || permission AS g, qualifier FROM role_permission
          WHERE role IN ('PostAward', 'NpiLead', 'CsrLead', 'Csr')
          ORDER BY (role || ':' || permission) COLLATE "C"`,
    );
    expect(seeded.map((r) => [r.g, r.qualifier])).toEqual(matrixGrants());
  });
});

describe('migration 0061: the schema half', () => {
  it('the role CHECK lists take the three new roles and still refuse others', async () => {
    const someone = persona('finance').id;
    await rolledBack(async (tx) => {
      for (const role of NEW_ROLES) {
        await tx.execute(
          sql`INSERT INTO user_role (id, user_id, role) VALUES (${uuidv7()}, ${someone}, ${role})`,
        );
      }
      await tx.execute(
        sql`UPDATE stage_definition SET owner_role = 'CsrLead' WHERE key = 'COMMIT_HANDOFF'`,
      );
    });
    for (const bad of ['CSR', 'NpiProjectEngineer', 'CCQ.Csr']) {
      expect(
        await pgError(
          db.execute(
            sql`INSERT INTO user_role (id, user_id, role) VALUES (${uuidv7()}, ${someone}, ${bad})`,
          ),
        ),
        bad,
      ).toBe('23514');
    }
    expect(
      await pgError(
        db.execute(sql`
          UPDATE role_permission SET role = 'NpiEngineer' WHERE role = 'Csr' AND permission = 'quote.read'`),
      ),
    ).toBe('23514');
    expect(
      await pgError(
        db.execute(
          sql`UPDATE stage_definition SET owner_role = 'Csrs' WHERE key = 'COMMIT_HANDOFF'`,
        ),
      ),
    ).toBe('23514');
  });

  it('the quote policy still uses the one six-argument function, now with the hand-off branch', async () => {
    const fns = await raw<{ args: number; src: string }>(
      db as never,
      sql`SELECT pronargs::int AS args, prosrc AS src FROM pg_proc WHERE proname = 'app_quote_visible'`,
    );
    expect(fns.map((f) => f.args)).toEqual([6]);
    expect(fns[0]!.src).toContain("'NpiLead', 'CsrLead', 'Csr'");
    expect(fns[0]!.src).toContain("IN ('COMMIT_HANDOFF', 'AWARDED')");
    const [policy] = await raw<{ qual: string; with_check: string }>(
      db as never,
      sql`SELECT qual, with_check FROM pg_policies WHERE tablename = 'quote' AND policyname = 'quote_app'`,
    );
    expect(policy!.qual).toContain('app_quote_visible');
    expect(policy!.with_check).toContain('app_quote_visible');
  });

  it('adds no table and no column (no Fabric change)', () => {
    expect(MIGRATION).not.toMatch(/CREATE TABLE|ADD COLUMN/i);
  });
});

describe('RLS: the hand-off roles (FB-35)', () => {
  const SCOPES: Scope[] = [
    { type: 'all' },
    { type: 'owner' },
    { type: 'region', values: ['Nowhere'] },
    { type: 'account_list', values: ['001000000000000NONE'] },
  ];

  async function oneQuoteIn(stage: string) {
    const [q] = await raw<{ id: string }>(
      db as never,
      sql`SELECT id FROM quote WHERE stage_key = ${stage} ORDER BY quote_number LIMIT 1`,
    );
    expect(q, stage).toBeDefined();
    return q!.id;
  }

  it.each(HANDOFF_ROLES)(
    '%s sees a Commit & Hand Off and a Closed – Won quote under every scope, and no Engineering one',
    async (role) => {
      const handoff = await oneQuoteIn('COMMIT_HANDOFF');
      const awarded = await oneQuoteIn('AWARDED');
      const earlier = await oneQuoteIn('ENG_REVIEW');
      for (const scope of SCOPES) {
        await as(db, { userId: uuidv7(), roles: [role], scope }, async (tx) => {
          const seen = async (id: string) =>
            (await raw(tx, sql`SELECT 1 FROM quote WHERE id = ${id}`)).length;
          expect(await seen(handoff), `${scope.type} handoff`).toBe(1);
          expect(await seen(awarded), `${scope.type} awarded`).toBe(1);
          expect(await seen(earlier), `${scope.type} earlier`).toBe(0);
          // Child rows follow the quote.
          const history = await raw<{ quote_id: string }>(
            tx,
            sql`SELECT DISTINCT quote_id FROM stage_history WHERE quote_id IN (${handoff}, ${earlier})`,
          );
          expect(history.map((r) => r.quote_id)).toEqual([handoff]);
        });
      }
    },
  );

  it.each(HANDOFF_ROLES)('%s sees no quote before the award', async (role) => {
    await as(db, { userId: uuidv7(), roles: [role], scope: { type: 'all' } }, async (tx) => {
      const early = await raw(
        tx,
        sql`SELECT 1 FROM quote WHERE stage_key NOT IN ('COMMIT_HANDOFF', 'AWARDED')`,
      );
      expect(early).toHaveLength(0);
    });
  });

  it('a region-scoped KAM who is also a CSR sees awards outside the region, and earlier quotes only inside it', async () => {
    const kam = persona('kam-region');
    await as(db, { userId: kam.id, roles: ['KAM', 'Csr'], scope: kam.scope }, async (tx) => {
      const seen = await raw<{ stage_key: string; region: string | null }>(
        tx,
        sql`SELECT stage_key, region FROM quote`,
      );
      const early = seen.filter((q) => !['COMMIT_HANDOFF', 'AWARDED'].includes(q.stage_key));
      expect(early.every((q) => q.region === 'West')).toBe(true);
      const [n] = await raw<{ n: number }>(
        db as never,
        sql`SELECT count(*)::int AS n FROM quote WHERE stage_key IN ('COMMIT_HANDOFF', 'AWARDED')`,
      );
      expect(seen.filter((q) => ['COMMIT_HANDOFF', 'AWARDED'].includes(q.stage_key))).toHaveLength(
        n!.n,
      );
    });
  });

  it.each(['npi-lead', 'csr-lead', 'csr', 'post-award'] as const)(
    'the %s persona is seeded with its role and reads the pricing-app history (rule 2)',
    async (key) => {
      const p = persona(key);
      const roles = await raw<{ role: string }>(
        db as never,
        sql`SELECT role FROM user_role WHERE user_id = ${p.id}`,
      );
      expect(roles.map((r) => r.role)).toEqual([...p.roles]);
      const [all] = await raw<{ n: number }>(
        db as never,
        sql`SELECT count(*)::int AS n FROM pricing_history_record`,
      );
      await asPersona(db, key, async (tx) => {
        const [n] = await raw<{ n: number }>(
          tx,
          sql`SELECT count(*)::int AS n FROM pricing_history_record`,
        );
        expect(n!.n).toBe(all!.n);
      });
    },
  );
});
