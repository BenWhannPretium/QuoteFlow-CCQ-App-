import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { FB57_SETTINGS } from '../seeds/config/settings';
import { VALUE_LISTS } from '../seeds/config/value-lists';
import type { Tx } from '../src/client';

/**
 * FB-57 (N1210-19; provisional, switched off) in existing environments: one migration.
 *
 * Schema: the new table quote_time_note ("I need more time, because …"): Fabric-safe types only (uuid,
 * text, date, timestamptz), row-level security as every quote child, insert-only for the app (no UPDATE,
 * DELETE or TRUNCATE), a note of at most 300 characters; and the value-list key time_extension_reason.
 * No existing row changes.
 *
 * Data: six settings (time_budget_enabled off, the baseline placeholders, the four numbers), provisional
 * and word for word as the seed, and the six reasons of time_extension_reason (Other asks for words).
 * Inserted only where absent; an Admin-edited row is left alone; a re-run changes nothing; a database with
 * no config yet is untouched.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs the data
 * statements in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb57_time_budgets.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = (() => {
  const start = MIGRATION.indexOf('-- FB-57: data.');
  return MIGRATION.slice(start)
    .split('--> statement-breakpoint')
    .filter((s) => /^(INSERT|UPDATE|DELETE)/i.test(s.replace(/--.*$/gm, '').trim()));
})();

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
/** A read outside the rolled-back tests (the helper takes a transaction). */
const read = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  db.transaction((tx) => raw<T>(tx, query));
const run = async (tx: Tx) => {
  for (const s of DATA) await tx.execute(sql.raw(s));
};

const KEYS = FB57_SETTINGS.map((s) => s.key);
const settings = (tx: Tx) =>
  raw<{ key: string; value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select key, value, description, provisional, version from app_setting
        where key in (${sql.join(
          KEYS.map((k) => sql`${k}`),
          sql`, `,
        )})
        order by key`,
  );
const reasons = (tx: Tx) =>
  raw<{
    code: string;
    label: string;
    sort: number;
    active: boolean;
    meta: unknown;
    provisional: boolean;
    version: number;
  }>(
    tx,
    sql`select code, label, sort, active, meta, provisional, version from value_list
        where list_key = 'time_extension_reason' order by sort`,
  );

describe('FB-57 migration: the quote_time_note table', () => {
  it('has Fabric-safe columns only, with the needed-by date nowhere on it', async () => {
    const cols = await read<{ column_name: string; data_type: string; is_nullable: string }>(
      sql`select column_name, data_type, is_nullable from information_schema.columns
          where table_name = 'quote_time_note' order by column_name`,
    );
    expect(cols).toEqual([
      { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
      { column_name: 'created_by', data_type: 'uuid', is_nullable: 'YES' },
      { column_name: 'id', data_type: 'uuid', is_nullable: 'NO' },
      { column_name: 'new_date', data_type: 'date', is_nullable: 'YES' },
      { column_name: 'note', data_type: 'text', is_nullable: 'YES' },
      { column_name: 'quote_id', data_type: 'uuid', is_nullable: 'NO' },
      { column_name: 'reason_code', data_type: 'text', is_nullable: 'NO' },
      { column_name: 'stage_key', data_type: 'text', is_nullable: 'NO' },
      { column_name: 'updated_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
    ]);
    // No statement touches an existing row of the quote.
    expect(MIGRATION.replace(/--.*$/gm, '')).not.toMatch(/UPDATE\s+"quote"/i);
  });

  it('is behind row-level security and insert-only for the app', async () => {
    const [t] = await read<{ rls: boolean; forced: boolean }>(
      sql`select relrowsecurity as rls, relforcerowsecurity as forced from pg_class
          where relname = 'quote_time_note'`,
    );
    expect(t).toEqual({ rls: true, forced: true });
    const [p] = await read<{ ins: boolean; sel: boolean; upd: boolean; del: boolean; tr: boolean }>(
      sql`select has_table_privilege('ccq_app', 'quote_time_note', 'INSERT') as ins,
                 has_table_privilege('ccq_app', 'quote_time_note', 'SELECT') as sel,
                 has_table_privilege('ccq_app', 'quote_time_note', 'UPDATE') as upd,
                 has_table_privilege('ccq_app', 'quote_time_note', 'DELETE') as del,
                 has_table_privilege('ccq_app', 'quote_time_note', 'TRUNCATE') as tr`,
    );
    expect(p).toEqual({ ins: true, sel: true, upd: false, del: false, tr: false });
  });

  it('refuses a note over 300 characters or an empty one', async () => {
    const [c] = await read<{ def: string }>(
      sql`select pg_get_constraintdef(oid) as def from pg_constraint
          where conname = 'quote_time_note_note_check'`,
    );
    expect(c?.def).toContain('char_length(note) >= 1');
    expect(c?.def).toContain('char_length(note) <= 300');
  });

  it('takes time_extension_reason in the value-list key check', async () => {
    await rolledBack(async (tx) => {
      await expect(
        tx.execute(
          sql`insert into value_list (id, list_key, code, label) values
              (gen_random_uuid(), 'time_extension_reason', 'X_TEST', 'Test')`,
        ),
      ).resolves.toBeDefined();
    });
  });
});

describe('FB-57 migration: settings and reasons', () => {
  it('has the two data inserts', () => {
    expect(DATA).toHaveLength(2);
  });

  it('the seed holds the six settings, the switch off, all provisional, word for word', async () => {
    await rolledBack(async (tx) => {
      const rows = await settings(tx);
      expect(rows).toEqual(
        [...FB57_SETTINGS]
          .sort((a, b) => a.key.localeCompare(b.key))
          .map((s) => ({
            key: s.key,
            value: s.value,
            description: s.description,
            provisional: true,
            version: 1,
          })),
      );
      expect(rows.find((r) => r.key === 'time_budget_enabled')?.value).toBe(false);
      expect(rows.find((r) => r.key === 'time_budget_baseline_days')?.description).toContain(
        'PLACEHOLDERS',
      );
    });
  });

  it('the seed holds the six reasons in order, Other asking for words, provisional', async () => {
    await rolledBack(async (tx) => {
      expect(await reasons(tx)).toEqual(
        VALUE_LISTS.time_extension_reason.map(([code, label, meta], i) => ({
          code,
          label,
          sort: (i + 1) * 10,
          active: true,
          meta: meta ?? {},
          provisional: true,
          version: 1,
        })),
      );
      VALUE_LISTS.time_extension_reason.forEach(([code, label], i) => {
        expect(MIGRATION).toContain(`('${code}', '${label}', ${(i + 1) * 10},`);
      });
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seededSettings = await settings(tx);
      const seededReasons = await reasons(tx);
      await tx.execute(
        sql`delete from app_setting where key in (${sql.join(
          KEYS.map((k) => sql`${k}`),
          sql`, `,
        )})`,
      );
      await tx.execute(sql`delete from value_list where list_key = 'time_extension_reason'`);
      await run(tx);
      expect(await settings(tx)).toEqual(seededSettings);
      expect(await reasons(tx)).toEqual(seededReasons);
      await run(tx);
      expect(await settings(tx)).toEqual(seededSettings);
      expect(await reasons(tx)).toEqual(seededReasons);
    });
  });

  it('leaves an Admin-edited or approved row alone and inserts only the missing ones', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '{"ENG_REVIEW":4}'::jsonb, provisional = false,
              approved_at = now(), version = version + 1
            where key = 'time_budget_baseline_days'`,
      );
      await tx.execute(sql`delete from app_setting where key = 'time_budget_max'`);
      await tx.execute(
        sql`update value_list set label = 'Customer', version = version + 1
            where list_key = 'time_extension_reason' and code = 'WAITING_CUSTOMER'`,
      );
      await tx.execute(
        sql`delete from value_list where list_key = 'time_extension_reason' and code = 'WORKLOAD'`,
      );
      await run(tx);
      const rows = await settings(tx);
      expect(rows.find((r) => r.key === 'time_budget_baseline_days')).toMatchObject({
        value: { ENG_REVIEW: 4 },
        provisional: false,
        version: 2,
      });
      expect(rows.find((r) => r.key === 'time_budget_max')).toMatchObject({
        value: 2,
        provisional: true,
        version: 1,
      });
      const list = await reasons(tx);
      expect(list.find((r) => r.code === 'WAITING_CUSTOMER')).toMatchObject({
        label: 'Customer',
        version: 2,
      });
      expect(list.find((r) => r.code === 'WORKLOAD')).toMatchObject({
        label: 'Workload',
        sort: 50,
        version: 1,
      });
    });
  });

  it('a database with no config yet is untouched (the seed inserts the same rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await tx.execute(sql`delete from value_list`);
      await run(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
      expect(await raw(tx, sql`select 1 from value_list`)).toEqual([]);
    });
  });
});
