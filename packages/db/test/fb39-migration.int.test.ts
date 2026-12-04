import { readdirSync, readFileSync } from 'node:fs';

import { PERMISSION_MATRIX } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { pgError, raw, testDb } from './helpers';
import { SF_OPPORTUNITY_RECORD_TYPES_DESCRIPTION } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-39 (N1203-12 to N1203-14, provisional) in existing environments.
 *
 * - Two nullable columns, Fabric-safe: handoff_record.promise_date (date) and
 *   sf_opportunity_snapshot.record_type_sf (text). Existing rows get nulls.
 * - handoff.promiseDate passes the regenerated CHECK lists.
 * - The setting salesforce_opportunity_record_types (`[]`, provisional, word for word as the seed) and
 *   the four handoff.promiseDate rows are added; an Admin-edited row is left alone; a re-run changes
 *   nothing; a database with no config is untouched (the seed inserts the same rows).
 * - The engineering lead's seeded capacity.signoff row is removed (the matrix no longer grants it); one
 *   the business approved or an Admin edited is left alone.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statements in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb39_capacity_handoff_salesforce.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- ── FB-39 (hand-written)'));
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

const KEY = 'salesforce_opportunity_record_types';
const setting = async (tx: Tx) =>
  raw<{ value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select value, description, provisional, version from app_setting where key = ${KEY}`,
  );
const promiseRows = async (tx: Tx) =>
  raw<{ role: string; qualifier: unknown; provisional: boolean }>(
    tx,
    sql`select role, qualifier, provisional from role_permission
        where permission = 'handoff.promiseDate' order by role`,
  );
const signoffRoles = async (tx: Tx) =>
  (
    await raw<{ role: string }>(
      tx,
      sql`select role from role_permission where permission = 'capacity.signoff' order by role`,
    )
  ).map((r) => r.role);

/** Before FB-39: none of its rows, and the lead's seeded capacity.signoff row. */
async function preFb39(tx: Tx) {
  await tx.execute(sql`delete from app_setting where key = ${KEY}`);
  await tx.execute(sql`delete from role_permission where permission = 'handoff.promiseDate'`);
  await tx.execute(sql`insert into role_permission (id, role, permission, qualifier, provisional)
      values (gen_random_uuid(), 'EngLead', 'capacity.signoff', null, true)`);
}

describe('FB-39 migration (capacity, hand-off, Salesforce record types)', () => {
  it('has a settings insert, a role_permission insert and the guarded delete to run', () => {
    expect(statements).toHaveLength(3);
  });

  it('adds two nullable, Fabric-safe columns', async () => {
    const cols = await raw<{
      table_name: string;
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      db as never,
      sql`select table_name, column_name, data_type, is_nullable from information_schema.columns
          where (table_name, column_name) in (('handoff_record', 'promise_date'),
            ('sf_opportunity_snapshot', 'record_type_sf'))
          order by table_name`,
    );
    expect(cols).toEqual([
      {
        table_name: 'handoff_record',
        column_name: 'promise_date',
        data_type: 'date',
        is_nullable: 'YES',
      },
      {
        table_name: 'sf_opportunity_snapshot',
        column_name: 'record_type_sf',
        data_type: 'text',
        is_nullable: 'YES',
      },
    ]);
  });

  it('the seed holds the empty list and the matrix rows (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      expect(await setting(tx)).toEqual([
        {
          value: [],
          description: SF_OPPORTUNITY_RECORD_TYPES_DESCRIPTION,
          provisional: true,
          version: 1,
        },
      ]);
      const rows = await promiseRows(tx);
      expect(rows.map((r) => r.role)).toEqual(
        Object.keys(PERMISSION_MATRIX['handoff.promiseDate']).sort(),
      );
      expect(rows.every((r) => r.provisional)).toBe(true);
      expect(await signoffRoles(tx)).toEqual(['ProductionScheduler']);
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = { setting: await setting(tx), rows: await promiseRows(tx) };
      await preFb39(tx);
      expect(await setting(tx)).toEqual([]);
      expect(await signoffRoles(tx)).toEqual(['EngLead', 'ProductionScheduler']);
      await runMigration(tx);
      expect(await setting(tx)).toEqual(seeded.setting);
      expect(await promiseRows(tx)).toEqual(seeded.rows);
      expect(await signoffRoles(tx)).toEqual(['ProductionScheduler']);
      await runMigration(tx);
      expect(await setting(tx)).toEqual(seeded.setting);
      expect(await promiseRows(tx)).toEqual(seeded.rows);
      expect(await signoffRoles(tx)).toEqual(['ProductionScheduler']);
    });
  });

  it('leaves an Admin-edited setting and an approved or edited lead sign-off row alone', async () => {
    await rolledBack(async (tx) => {
      await preFb39(tx);
      await runMigration(tx);
      await tx.execute(
        sql`update app_setting set value = '["New Product Development"]'::jsonb, version = version + 1
            where key = ${KEY}`,
      );
      await runMigration(tx);
      expect((await setting(tx))[0]).toMatchObject({
        value: ['New Product Development'],
        version: 2,
      });
    });
    for (const change of [
      sql`update role_permission set version = version + 1
          where role = 'EngLead' and permission = 'capacity.signoff'`,
      sql`update role_permission set provisional = false, approved_at = now()
          where role = 'EngLead' and permission = 'capacity.signoff'`,
    ]) {
      await rolledBack(async (tx) => {
        await preFb39(tx);
        await tx.execute(change);
        await runMigration(tx);
        expect(await signoffRoles(tx)).toEqual(['EngLead', 'ProductionScheduler']);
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

  it('the regenerated CHECK lists accept handoff.promiseDate and still refuse an unknown one', async () => {
    await rolledBack(async (tx) => {
      await preFb39(tx);
      await runMigration(tx);
      expect(await promiseRows(tx)).toHaveLength(4);
      expect(
        await pgError(
          tx.execute(
            sql`insert into role_permission (id, role, permission, provisional)
                values (gen_random_uuid(), 'Admin', 'handoff.promiseUnknown', true)`,
          ),
        ),
      ).toBe('23514');
    });
  });
});
