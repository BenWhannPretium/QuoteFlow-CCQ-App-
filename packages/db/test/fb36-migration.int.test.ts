import { readdirSync, readFileSync } from 'node:fs';

import { HANDOFF_READ_STAGE_KEYS, PERMISSION_MATRIX } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { pgError, raw, testDb } from './helpers';
import {
  HANDOFF_CSR_ASSIGNMENT_DESCRIPTION,
  HANDOFF_CSR_HELP_DESCRIPTION,
  HANDOFF_NPI_ASSIGNMENT_DESCRIPTION,
  HANDOFF_NPI_HELP_DESCRIPTION,
} from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-36 (N1201-11, N1201-12; provisional) in existing environments.
 *
 * - The six assignment columns on handoff_record (nullable; each trio all set or all null).
 * - The two new permissions pass the regenerated CHECK lists (role_permission, gate_definition).
 * - The two switches (OFF) and the two help lines are added, provisional and word for word as the seed;
 *   an Admin-edited or approved row is left alone; a re-run changes nothing; a database with no config
 *   is untouched (the seed inserts the same rows).
 * - The four role_permission rows (NpiLead and CsrLead stage-qualified, Admin unrestricted) likewise.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statements in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb36_handoff_npi_csr.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- ── FB-36 (hand-written)'));
const statements = DATA.split('--> statement-breakpoint').filter((s) => {
  const body = s.replace(/--.*$/gm, '').trim();
  return body !== '' && /^(INSERT|UPDATE)/i.test(body);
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

const SETTINGS: Record<string, { value: unknown; description: string }> = {
  handoff_npi_assignment_enabled: { value: false, description: HANDOFF_NPI_ASSIGNMENT_DESCRIPTION },
  handoff_csr_assignment_enabled: { value: false, description: HANDOFF_CSR_ASSIGNMENT_DESCRIPTION },
  handoff_npi_help_text: {
    value:
      'The NPI hand-off lead reviews the award and assigns an NPI project engineer (post-award). The assignment is the hand-off acceptance.',
    description: HANDOFF_NPI_HELP_DESCRIPTION,
  },
  handoff_csr_help_text: {
    value:
      'A CSR lead assigns the CSR who looks after the customer after the award. It does not hold up closing the quote.',
    description: HANDOFF_CSR_HELP_DESCRIPTION,
  },
};
const KEYS = Object.keys(SETTINGS);
const PERMS = ['handoff.review', 'handoff.assignCsr'] as const;

const settings = async (tx: Tx) =>
  raw<{ key: string; value: unknown; description: string; provisional: boolean }>(
    tx,
    sql`select key, value, description, provisional from app_setting where key in ${sql.raw(
      `(${KEYS.map((k) => `'${k}'`).join(', ')})`,
    )} order by key`,
  );
const permissionRows = async (tx: Tx) =>
  raw<{ role: string; permission: string; qualifier: unknown; provisional: boolean }>(
    tx,
    sql`select role, permission, qualifier, provisional from role_permission
        where permission in ('handoff.review', 'handoff.assignCsr') order by permission, role`,
  );

/** Before FB-36: none of its settings or permission rows. */
async function preFb36(tx: Tx) {
  await tx.execute(
    sql`delete from app_setting where key in ${sql.raw(`(${KEYS.map((k) => `'${k}'`).join(', ')})`)}`,
  );
  await tx.execute(
    sql`delete from role_permission where permission in ('handoff.review', 'handoff.assignCsr')`,
  );
}

/** A hand-off record (the synthetic seed has some; one is added on a quote without one otherwise). */
async function aHandoff(tx: Tx): Promise<{ id: string; created_by: string }> {
  const pick = () =>
    raw<{ id: string; created_by: string }>(
      tx,
      sql`select id, created_by from handoff_record order by id limit 1`,
    );
  const [found] = await pick();
  if (found) return found;
  await tx.execute(sql`insert into handoff_record (id, quote_id, acceptance_evidence, created_by)
      select gen_random_uuid(), q.id, 'po', q.kam_user_id from quote q order by q.quote_number limit 1`);
  return (await pick())[0]!;
}

const STAGES = { kind: 'stages', stageKeys: [...HANDOFF_READ_STAGE_KEYS] };

describe('FB-36 migration (who receives an award)', () => {
  it('has a settings insert and a role_permission insert to run', () => {
    expect(statements).toHaveLength(2);
  });

  it('adds the six nullable columns; each trio is all set or all null', async () => {
    const cols = await db.transaction((tx) =>
      raw<{ column_name: string; data_type: string; is_nullable: string }>(
        tx,
        sql`select column_name, data_type, is_nullable from information_schema.columns
          where table_name = 'handoff_record' and (column_name like 'npi_%' or column_name like 'csr_%')
          order by column_name`,
      ),
    );
    expect(cols).toEqual([
      { column_name: 'csr_assigned_at', data_type: 'timestamp with time zone', is_nullable: 'YES' },
      { column_name: 'csr_assigned_by', data_type: 'uuid', is_nullable: 'YES' },
      { column_name: 'csr_user_id', data_type: 'uuid', is_nullable: 'YES' },
      { column_name: 'npi_assigned_at', data_type: 'timestamp with time zone', is_nullable: 'YES' },
      { column_name: 'npi_assigned_by', data_type: 'uuid', is_nullable: 'YES' },
      { column_name: 'npi_engineer_id', data_type: 'uuid', is_nullable: 'YES' },
    ]);
    await rolledBack(async (tx) => {
      const h = await aHandoff(tx);
      expect(
        await pgError(
          tx.execute(
            sql`update handoff_record set npi_engineer_id = ${h.created_by} where id = ${h.id}`,
          ),
        ),
      ).toBe('23514');
    });
    await rolledBack(async (tx) => {
      const h = await aHandoff(tx);
      // All three set is accepted.
      await tx.execute(
        sql`update handoff_record set csr_user_id = ${h.created_by}, csr_assigned_by = ${h.created_by},
            csr_assigned_at = now() where id = ${h.id}`,
      );
      // A date with no CSR is refused.
      expect(
        await pgError(
          tx.execute(sql`update handoff_record set csr_user_id = null where id = ${h.id}`),
        ),
      ).toBe('23514');
    });
  });

  it('the seed holds both switches off and the matrix rows (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      const rows = await settings(tx);
      expect(rows.map((r) => r.key)).toEqual([...KEYS].sort());
      for (const r of rows) {
        expect(r).toMatchObject({ provisional: true, ...SETTINGS[r.key] });
      }
      expect(await permissionRows(tx)).toEqual([
        { role: 'Admin', permission: 'handoff.assignCsr', qualifier: null, provisional: true },
        { role: 'CsrLead', permission: 'handoff.assignCsr', qualifier: STAGES, provisional: true },
        { role: 'Admin', permission: 'handoff.review', qualifier: null, provisional: true },
        { role: 'NpiLead', permission: 'handoff.review', qualifier: STAGES, provisional: true },
      ]);
      // The rows mirror the matrix (policy/matrix.ts is the control).
      for (const p of PERMS) {
        expect(Object.keys(PERMISSION_MATRIX[p]).sort()).toEqual(
          (await permissionRows(tx))
            .filter((r) => r.permission === p)
            .map((r) => r.role)
            .sort(),
        );
      }
    });
  });

  it('adds the settings and rows to an existing environment, as the seed has them; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = { settings: await settings(tx), perms: await permissionRows(tx) };
      await preFb36(tx);
      expect(await settings(tx)).toEqual([]);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded.settings);
      expect(await permissionRows(tx)).toEqual(seeded.perms);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded.settings);
      expect(await permissionRows(tx)).toEqual(seeded.perms);
    });
  });

  it('leaves an Admin-edited or approved row alone', async () => {
    await rolledBack(async (tx) => {
      await preFb36(tx);
      await runMigration(tx);
      await tx.execute(
        sql`update app_setting set value = 'true'::jsonb, description = 'edited by an Admin', version = version + 1
            where key = 'handoff_npi_assignment_enabled'`,
      );
      await tx.execute(
        sql`update app_setting set provisional = false, approved_at = now()
            where key = 'handoff_csr_help_text'`,
      );
      await tx.execute(
        sql`update role_permission set qualifier = null, version = version + 1
            where role = 'NpiLead' and permission = 'handoff.review'`,
      );
      await runMigration(tx);
      const rows = await settings(tx);
      expect(rows.find((r) => r.key === 'handoff_npi_assignment_enabled')).toMatchObject({
        value: true,
        description: 'edited by an Admin',
      });
      expect(rows.find((r) => r.key === 'handoff_csr_help_text')).toMatchObject({
        provisional: false,
      });
      expect(
        (await permissionRows(tx)).find(
          (r) => r.role === 'NpiLead' && r.permission === 'handoff.review',
        ),
      ).toMatchObject({ qualifier: null });
    });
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

  it('the regenerated CHECK lists accept the two permissions and still refuse an unknown one', async () => {
    await rolledBack(async (tx) => {
      await preFb36(tx);
      await runMigration(tx);
      expect(
        await pgError(
          tx.execute(
            sql`insert into role_permission (id, role, permission, provisional)
                values (gen_random_uuid(), 'Admin', 'handoff.unknown', true)`,
          ),
        ),
      ).toBe('23514');
    });
  });
});
