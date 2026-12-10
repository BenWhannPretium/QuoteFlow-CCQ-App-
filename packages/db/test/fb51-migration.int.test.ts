import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import {
  INTAKE_FIELD_HELP,
  INTAKE_RESIN_BLEND_MAX_ROWS_DESCRIPTION,
} from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-51 (N1209-06, provisional) in existing environments.
 *
 * - quote.resin_blend and quote_item.resin_blend (jsonb NOT NULL, '[]') with their Fabric companions
 *   resin_blend_json, kept by the zz_fabric_json trigger: every existing item reads [] (no blend).
 * - "Blend of resins" (BLEND, meta blend, provisional) is added to the Resin list only where it is absent
 *   and the list is neither approved nor Admin-edited (the resin list is owner-approved in every
 *   environment that ran 0036, so there the config seed adds it, provisional, until the owner approves it).
 * - MDPE (FB-46, migration 0074) exactly as 0074 inserts it (unapproved, never edited) is marked blendPart
 *   false, once; an approved, Admin-edited or Admin-made MDPE is left alone. The seed carries the same.
 * - The setting intake_resin_blend_max_rows (4, provisional), only where absent; the help (resin reworded
 *   only while it holds the seeded words, resin_blend added where absent). An approved row is left alone.
 * - A re-run changes nothing; a database with no config is untouched.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb48_51_intake_pricing.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const START = MIGRATION.indexOf('-- FB-51: data.');
const DATA = MIGRATION.slice(START);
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

const OLD_RESIN_HELP = 'Resin decides the process, the machine and much of the cost.';
const KEY = 'intake_resin_blend_max_rows';

/** The config as it stood before FB-51: no BLEND, the old resin help, no blend help, no setting. */
async function preFb51(tx: Tx, { approvedList }: { approvedList: boolean }) {
  await tx.execute(sql`delete from value_list where list_key = 'resin' and code = 'BLEND'`);
  await tx.execute(
    approvedList
      ? sql`update value_list set approved_at = coalesce(approved_at, now()) where list_key = 'resin'`
      : sql`update value_list set approved_at = null, version = 1 where list_key = 'resin'`,
  );
  await tx.execute(sql`
    update app_setting
      set value = jsonb_set(value - 'resin_blend', '{resin}', to_jsonb(${OLD_RESIN_HELP}::text))
      where key = 'intake_field_help'`);
  await tx.execute(sql`delete from app_setting where key = ${KEY}`);
}

const MDPE_LABEL = 'MDPE (HDPE / LDPE blend)';
/** Bundle A's 0074 MDPE insert, run as written (the row it leaves is what this migration must match). */
const BUNDLE_A = readFileSync(
  new URL(
    `../migrations/${readdirSync(new URL('../migrations/', import.meta.url)).find((f) => f.endsWith('_fb45_46_engineering.sql'))!}`,
    import.meta.url,
  ),
  'utf8',
);
const BUNDLE_A_MDPE_INSERT = BUNDLE_A.split('--> statement-breakpoint').find((s) =>
  s.includes("('resin', 'MDPE', 'MDPE (HDPE / LDPE blend)'"),
)!;
async function mdpeAsBundleAInsertsIt(tx: Tx) {
  await tx.execute(sql`delete from value_list where list_key = 'resin' and code = 'MDPE'`);
  await tx.execute(sql.raw(BUNDLE_A_MDPE_INSERT));
}
const mdpe = async (tx: Tx) =>
  (
    await raw<{ label: string; meta: unknown; sort: number; version: number }>(
      tx,
      sql`select label, meta, sort, version from value_list where list_key = 'resin' and code = 'MDPE'`,
    )
  )[0];

const blendEntry = async (tx: Tx) =>
  (
    await raw<{ label: string; meta: unknown; provisional: boolean; active: boolean }>(
      tx,
      sql`select label, meta, provisional, active from value_list
          where list_key = 'resin' and code = 'BLEND'`,
    )
  )[0];
const help = async (tx: Tx) =>
  (
    await raw<{ value: Record<string, string>; version: number }>(
      tx,
      sql`select value, version from app_setting where key = 'intake_field_help'`,
    )
  )[0]!;
const setting = async (tx: Tx) =>
  (
    await raw<{ value: unknown; description: string; provisional: boolean }>(
      tx,
      sql`select value, description, provisional from app_setting where key = ${KEY}`,
    )
  )[0];

describe('FB-51 migration (existing environments)', () => {
  it('has the list entry, MDPE, the setting and two help statements to run', () => {
    expect(START).toBeGreaterThan(-1);
    expect(statements).toHaveLength(5);
  });

  it('adds resin_blend (jsonb, NOT NULL, []) and its Fabric companion on quote and quote_item', async () => {
    await rolledBack(async (tx) => {
      for (const table of ['quote', 'quote_item']) {
        expect(
          await raw(
            tx,
            sql`select column_name, data_type, is_nullable, column_default from information_schema.columns
                where table_name = ${table} and column_name in ('resin_blend', 'resin_blend_json')
                order by column_name`,
          ),
          table,
        ).toEqual([
          {
            column_name: 'resin_blend',
            data_type: 'jsonb',
            is_nullable: 'NO',
            column_default: "'[]'::jsonb",
          },
          {
            column_name: 'resin_blend_json',
            data_type: 'text',
            is_nullable: 'YES',
            column_default: null,
          },
        ]);
      }
      // Every existing item and quote reads no blend, and its companion is filled.
      for (const table of ['quote', 'quote_item']) {
        const rows = await raw<{ n: number }>(
          tx,
          sql`select count(*)::int as n from ${sql.identifier(table)}
              where resin_blend <> '[]'::jsonb or resin_blend_json is distinct from '[]'`,
        );
        expect(rows[0]!.n, table).toBe(0);
      }
    });
  });

  it('the trigger keeps the companion in step with the item', async () => {
    await rolledBack(async (tx) => {
      const [item] = await raw<{ id: string }>(tx, sql`select id from quote_item limit 1`);
      if (!item) return; // no item in this database: the column checks above still ran
      await tx.execute(sql`
        update quote_item set resin_blend = '[{"resin":"HDPE","pct":50},{"resin":"LDPE","pct":50}]'::jsonb
          where id = ${item.id}`);
      const [row] = await raw<{ resin_blend_json: string }>(
        tx,
        sql`select resin_blend_json from quote_item where id = ${item.id}`,
      );
      expect(JSON.parse(row!.resin_blend_json)).toEqual([
        { resin: 'HDPE', pct: 50 },
        { resin: 'LDPE', pct: 50 },
      ]);
    });
  });

  it('the seed holds the entry (provisional, in an approved list), the setting and the help', async () => {
    await rolledBack(async (tx) => {
      expect(await blendEntry(tx)).toEqual({
        label: 'Blend of resins',
        meta: { blend: true },
        provisional: true,
        active: true,
      });
      expect(
        await raw(
          tx,
          sql`select approved_at from value_list where list_key = 'resin' and code = 'BLEND'`,
        ),
      ).toEqual([{ approved_at: null }]);
      expect(await setting(tx)).toEqual({
        value: 4,
        description: INTAKE_RESIN_BLEND_MAX_ROWS_DESCRIPTION,
        provisional: true,
      });
      const h = await help(tx);
      expect(h.value.resin).toBe(INTAKE_FIELD_HELP.resin);
      expect(h.value.resin_blend).toBe(INTAKE_FIELD_HELP.resin_blend);
    });
  });

  it('an unapproved, unedited list gets the entry; the rest reaches the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      await preFb51(tx, { approvedList: false });
      const version = (await help(tx)).version;
      await runMigration(tx);
      expect(await blendEntry(tx)).toEqual({
        label: 'Blend of resins',
        meta: { blend: true },
        provisional: true,
        active: true,
      });
      expect(await setting(tx)).toEqual({
        value: 4,
        description: INTAKE_RESIN_BLEND_MAX_ROWS_DESCRIPTION,
        provisional: true,
      });
      const h = await help(tx);
      expect(h.value.resin).toBe(INTAKE_FIELD_HELP.resin);
      expect(h.value.resin_blend).toBe(INTAKE_FIELD_HELP.resin_blend);
      expect(h.version).toBe(version + 2);

      const snapshot = async () => ({
        lists: await raw(
          tx,
          sql`select code, label, meta, version from value_list where list_key = 'resin' order by code`,
        ),
        settings: await raw(tx, sql`select key, value, version from app_setting order by key`),
      });
      const before = await snapshot();
      await runMigration(tx);
      expect(await snapshot()).toEqual(before);
    });
  });

  it('an approved resin list does not get the entry from the migration (the seed adds it, provisional)', async () => {
    await rolledBack(async (tx) => {
      await preFb51(tx, { approvedList: true });
      await runMigration(tx);
      expect(await blendEntry(tx)).toBeUndefined();
      // The setting and the help still arrive: the rows are inert without the entry.
      expect(await setting(tx)).toMatchObject({ value: 4 });
    });
  });

  it('an Admin-edited resin list does not get the entry', async () => {
    await rolledBack(async (tx) => {
      await preFb51(tx, { approvedList: false });
      await tx.execute(
        sql`update value_list set label = 'Polypropylene', version = 2 where list_key = 'resin' and code = 'PP'`,
      );
      await runMigration(tx);
      expect(await blendEntry(tx)).toBeUndefined();
    });
  });

  it('marks MDPE as 0074 inserts it blendPart false, once, whatever sort the seed gave it', async () => {
    await rolledBack(async (tx) => {
      await preFb51(tx, { approvedList: false });
      await mdpeAsBundleAInsertsIt(tx);
      expect(await mdpe(tx)).toEqual({ label: MDPE_LABEL, meta: {}, sort: 55, version: 1 });
      await runMigration(tx);
      expect(await mdpe(tx)).toEqual({
        label: MDPE_LABEL,
        meta: { blendPart: false },
        sort: 55,
        version: 2,
      });
      await runMigration(tx);
      expect(await mdpe(tx)).toMatchObject({ meta: { blendPart: false }, version: 2 });

      // The test site after bundle A's deploy: the config seed moved it to its own sort (version 1 still).
      await mdpeAsBundleAInsertsIt(tx);
      await tx.execute(
        sql`update value_list set sort = 60 where list_key = 'resin' and code = 'MDPE'`,
      );
      await runMigration(tx);
      expect(await mdpe(tx)).toMatchObject({ meta: { blendPart: false }, sort: 60, version: 2 });
    });
  });

  it('leaves an approved MDPE, an Admin-edited MDPE and an Admin’s own MDPE entry alone', async () => {
    const cases: [string, ReturnType<typeof sql>][] = [
      [
        'approved',
        sql`update value_list set approved_at = now() where list_key = 'resin' and code = 'MDPE'`,
      ],
      [
        'relabelled by an Admin',
        sql`update value_list set label = 'MDPE', version = 2 where list_key = 'resin' and code = 'MDPE'`,
      ],
      [
        'deactivated by an Admin',
        sql`update value_list set active = false, version = 2 where list_key = 'resin' and code = 'MDPE'`,
      ],
      [
        'an Admin’s own entry',
        sql`update value_list set label = 'Medium-density PE', meta = '{"note":"x"}'::jsonb
          where list_key = 'resin' and code = 'MDPE'`,
      ],
    ];
    for (const [name, change] of cases) {
      await rolledBack(async (tx) => {
        await preFb51(tx, { approvedList: false });
        await mdpeAsBundleAInsertsIt(tx);
        await tx.execute(change);
        const before = await raw(
          tx,
          sql`select * from value_list where list_key = 'resin' and code = 'MDPE'`,
        );
        await runMigration(tx);
        expect(
          await raw(tx, sql`select * from value_list where list_key = 'resin' and code = 'MDPE'`),
          name,
        ).toEqual(before);
      });
    }
  });

  it('a database migrated from empty and seeded holds MDPE marked once (0074 adds it, 0075 marks it)', async () => {
    // The resin list is made by the migrations (0036), so 0074 inserts MDPE and 0075 marks it before the
    // seed runs; the seed then leaves it (version 2). The seed's own entry carries the same meta.
    await rolledBack(async (tx) => {
      expect(await mdpe(tx)).toEqual({
        label: MDPE_LABEL,
        meta: { blendPart: false },
        sort: 55,
        version: 2,
      });
    });
  });

  it('leaves an Admin-set maximum, Admin help words and an approved help row alone', async () => {
    await rolledBack(async (tx) => {
      await preFb51(tx, { approvedList: false });
      await tx.execute(sql`
        insert into app_setting (id, key, value, description, provisional)
        values (gen_random_uuid(), ${KEY}, '3'::jsonb, 'Admin', false)`);
      await tx.execute(sql`
        update app_setting set value = jsonb_set(value, '{resin}', '"An Admin''s words"')
          where key = 'intake_field_help'`);
      await runMigration(tx);
      expect(await setting(tx)).toMatchObject({ value: 3, provisional: false });
      const h = await help(tx);
      expect(h.value.resin).toBe("An Admin's words");
      expect(h.value.resin_blend).toBe(INTAKE_FIELD_HELP.resin_blend);

      await preFb51(tx, { approvedList: false });
      await tx.execute(
        sql`update app_setting set approved_at = now() where key = 'intake_field_help'`,
      );
      const approved = await help(tx);
      await runMigration(tx);
      expect(await help(tx)).toEqual(approved);
    });
  });

  it('a database with no config yet is untouched (the seed inserts the same rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await tx.execute(sql`delete from value_list where list_key = 'resin'`);
      await runMigration(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
      expect(await raw(tx, sql`select 1 from value_list where list_key = 'resin'`)).toEqual([]);
    });
  });
});
