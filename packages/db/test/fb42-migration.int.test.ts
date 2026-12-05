import { readdirSync, readFileSync } from 'node:fs';

import { PERMISSION_MATRIX, ROLES, SETTING_SPECS } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { asPersona, pgError, persona, raw, testDb } from './helpers';
import {
  CSR_TEAMS_DESCRIPTION,
  FINANCE_READS_COSTING_WORKBOOK_DESCRIPTION,
  HANDOFF_NPI_ASSIGNEE_ROLES_DESCRIPTION,
} from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-42 (N1204-11 to N1204-15, provisional) in existing environments.
 *
 * - ProductEngineer passes the regenerated role CHECK lists and roi.read the permission CHECK lists.
 * - The quote policy admits ProductEngineer in Commit & Hand Off and Closed – Won only, like the other
 *   hand-off roles; the pricing-app history policy drops Finance and admits ProductEngineer.
 * - The matrix rows (ProductEngineer's three reads, roi.read for all sixteen roles) are added; Finance's
 *   seeded quote.read.commercialFields and offer.read rows are removed (an approved or Admin-edited one
 *   is left alone).
 * - The three settings (true, ["PostAward"], []) are added word for word as the seed; an Admin-edited
 *   row is left alone; a re-run changes nothing; a database with no config is untouched.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statements in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb42_roles_finance.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- ── FB-42 (hand-written)'));
const statements = DATA.split('--> statement-breakpoint').filter((s) => {
  const body = s.replace(/--.*$/gm, '').trim();
  return body !== '' && /^(INSERT|UPDATE|DELETE)/i.test(body);
});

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

const KEYS = ['csr_teams', 'finance_reads_costing_workbook', 'handoff_npi_assignee_roles'];
const settings = async (tx: Tx) =>
  raw<{ key: string; value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select key, value, description, provisional, version from app_setting
        where key in ('csr_teams', 'finance_reads_costing_workbook', 'handoff_npi_assignee_roles')
        order by key`,
  );
const fb42Rows = async (tx: Tx) =>
  raw<{ role: string; permission: string; qualifier: unknown; provisional: boolean }>(
    tx,
    sql`select role, permission, qualifier, provisional from role_permission
        where permission = 'roi.read' or role = 'ProductEngineer'
          or (role = 'Finance' and permission in ('quote.read.commercialFields', 'offer.read'))
        order by role, permission`,
  );
const financeFigureRows = async (tx: Tx) =>
  (
    await raw<{ permission: string }>(
      tx,
      sql`select permission from role_permission
          where role = 'Finance' and permission in ('quote.read.commercialFields', 'offer.read')
          order by permission`,
    )
  ).map((r) => r.permission);

/** Before FB-42: no ProductEngineer or roi.read rows, Finance's two seeded rows, none of the settings. */
async function preFb42(tx: Tx) {
  await tx.execute(sql`delete from app_setting where key in ('csr_teams',
      'finance_reads_costing_workbook', 'handoff_npi_assignee_roles')`);
  await tx.execute(
    sql`delete from role_permission where permission = 'roi.read' or role = 'ProductEngineer'`,
  );
  await tx.execute(sql`insert into role_permission (id, role, permission, qualifier, provisional)
      values (gen_random_uuid(), 'Finance', 'quote.read.commercialFields', null, true),
             (gen_random_uuid(), 'Finance', 'offer.read', null, true)`);
}

describe('FB-42 migration (Finance, the product engineer, CSR teams)', () => {
  it('has a role_permission insert, the guarded Finance delete and a settings insert to run', () => {
    expect(statements).toHaveLength(3);
  });

  it('the seed holds the three settings and the matrix rows (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      expect(await settings(tx)).toEqual([
        {
          key: 'csr_teams',
          value: [],
          description: CSR_TEAMS_DESCRIPTION,
          provisional: true,
          version: 1,
        },
        {
          key: 'finance_reads_costing_workbook',
          value: true,
          description: FINANCE_READS_COSTING_WORKBOOK_DESCRIPTION,
          provisional: true,
          version: 1,
        },
        {
          key: 'handoff_npi_assignee_roles',
          value: ['PostAward'],
          description: HANDOFF_NPI_ASSIGNEE_ROLES_DESCRIPTION,
          provisional: true,
          version: 1,
        },
      ]);
      const roiRead = (await fb42Rows(tx)).filter((r) => r.permission === 'roi.read');
      expect(roiRead.map((r) => r.role).sort()).toEqual([...ROLES].sort());
      expect(Object.keys(PERMISSION_MATRIX['roi.read']).sort()).toEqual([...ROLES].sort());
      const pe = (await fb42Rows(tx))
        .filter((r) => r.role === 'ProductEngineer')
        .map((r) => r.permission);
      expect(pe).toEqual(['offer.read', 'quote.read', 'quote.read.commercialFields', 'roi.read']);
      expect(await financeFigureRows(tx)).toEqual([]);
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = { settings: await settings(tx), rows: await fb42Rows(tx) };
      await preFb42(tx);
      expect(await settings(tx)).toEqual([]);
      expect(await financeFigureRows(tx)).toEqual(['offer.read', 'quote.read.commercialFields']);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded.settings);
      expect(await fb42Rows(tx)).toEqual(seeded.rows);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded.settings);
      expect(await fb42Rows(tx)).toEqual(seeded.rows);
    });
  });

  it('leaves an Admin-edited setting, and an approved or edited Finance row, alone', async () => {
    await rolledBack(async (tx) => {
      await preFb42(tx);
      await runMigration(tx);
      await tx.execute(
        sql`update app_setting set value = 'false'::jsonb, version = version + 1
            where key = 'finance_reads_costing_workbook'`,
      );
      await runMigration(tx);
      expect(
        (await settings(tx)).find((s) => s.key === 'finance_reads_costing_workbook'),
      ).toMatchObject({ value: false, version: 2 });
    });
    for (const change of [
      sql`update role_permission set version = version + 1
          where role = 'Finance' and permission = 'offer.read'`,
      sql`update role_permission set provisional = false, approved_at = now()
          where role = 'Finance' and permission = 'offer.read'`,
    ]) {
      await rolledBack(async (tx) => {
        await preFb42(tx);
        await tx.execute(change);
        await runMigration(tx);
        expect(await financeFigureRows(tx)).toEqual(['offer.read']);
      });
    }
  });

  it('a database with no config yet is untouched (the seed inserts the same rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await tx.execute(sql`delete from role_permission`);
      await runMigration(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
      expect(await raw(tx, sql`select 1 from role_permission`)).toEqual([]);
    });
  });

  it('the regenerated CHECK lists accept ProductEngineer and roi.read and still refuse unknown ones', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from role_permission where role = 'ProductEngineer'`);
      await tx.execute(sql`insert into role_permission (id, role, permission, provisional)
          values (gen_random_uuid(), 'ProductEngineer', 'roi.read', true)`);
      await tx.execute(sql`insert into user_role (id, user_id, role)
          values (gen_random_uuid(), ${persona('admin').id}, 'ProductEngineer')`);
      expect(
        await pgError(
          tx.execute(sql`insert into role_permission (id, role, permission, provisional)
              values (gen_random_uuid(), 'ProductEngineerX', 'roi.read', true)`),
        ),
      ).toBe('23514');
    });
    await rolledBack(async (tx) => {
      expect(
        await pgError(
          tx.execute(sql`insert into role_permission (id, role, permission, provisional)
              values (gen_random_uuid(), 'Admin', 'roi.readAll', true)`),
        ),
      ).toBe('23514');
    });
  });

  it('every settings key is one the Admin console validates', () => {
    for (const key of KEYS) expect(SETTING_SPECS.map((s) => s.key)).toContain(key);
  });
});

describe('FB-42 under RLS', () => {
  const count = (tx: Tx, query: ReturnType<typeof sql>) =>
    raw<{ n: number }>(tx, query).then((r) => r[0]!.n);

  it('Finance reads no pricing-app history (N1204-11); Pricing and the product engineer read all of it', async () => {
    const all = await count(
      db as never,
      sql`select count(*)::int as n from pricing_history_record`,
    );
    expect(all).toBeGreaterThan(0);
    await asPersona(db, 'finance', async (tx) => {
      expect(await count(tx, sql`select count(*)::int as n from pricing_history_record`)).toBe(0);
    });
    for (const key of ['pricing', 'product-engineer'] as const) {
      await asPersona(db, key, async (tx) => {
        expect(await count(tx, sql`select count(*)::int as n from pricing_history_record`)).toBe(
          all,
        );
      });
    }
  });

  it('Finance still sees every quote (its figures are redacted in the API, not here)', async () => {
    const all = await count(db as never, sql`select count(*)::int as n from quote`);
    await asPersona(db, 'finance', async (tx) => {
      expect(await count(tx, sql`select count(*)::int as n from quote`)).toBe(all);
    });
  });

  it('the product engineer sees Commit & Hand Off and Closed – Won only, whatever their scope', async () => {
    const [handoff] = await raw<{ n: number }>(
      db as never,
      sql`select count(*)::int as n from quote where stage_key in ('COMMIT_HANDOFF', 'AWARDED')`,
    );
    expect(handoff!.n).toBeGreaterThan(0);
    await asPersona(db, 'product-engineer', async (tx) => {
      const seen = await raw<{ stage_key: string }>(tx, sql`select stage_key from quote`);
      expect(seen).toHaveLength(handoff!.n);
      expect(seen.every((q) => ['COMMIT_HANDOFF', 'AWARDED'].includes(q.stage_key))).toBe(true);
    });
  });

  it('the product-engineer persona is seeded with its role', async () => {
    const p = persona('product-engineer');
    const roles = await raw<{ role: string }>(
      db as never,
      sql`select role from user_role where user_id = ${p.id}`,
    );
    expect(roles.map((r) => r.role)).toEqual(['ProductEngineer']);
  });
});
