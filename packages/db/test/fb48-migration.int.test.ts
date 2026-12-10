import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { COLOR_MATCH_FORM_URL_DESCRIPTION, INTAKE_FIELD_HELP } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-48 (N1209-02 to N1209-04, provisional) in existing environments.
 *
 * - Two item columns on quote and quote_item: color_added (NOT NULL, false) and like_item_ref.
 * - A quote or item already holding a colorant (any colour but Natural) gets color_added; its colour code,
 *   retired or not, is not touched.
 * - The colour list becomes In-house colour and Custom colour; Natural, Stock white and Stock black go
 *   inactive without their resin restriction; only where the entry is unapproved and as seeded.
 * - The help (color_type reworded, color_added and like_item_ref added) and the colour match form link
 *   (empty, provisional) as the seed; an approved or Admin-edited row is left alone.
 * - A re-run changes nothing; a database with no config is untouched.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statements in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb48_51_intake_pricing.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const START = MIGRATION.indexOf('-- FB-48: data.');
const END = MIGRATION.indexOf('-- ── FB-49');
const DATA = MIGRATION.slice(START, END === -1 ? undefined : END);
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

type Entry = { code: string; label: string; sort: number; active: boolean; meta: unknown };
const colours = async (tx: Tx) =>
  raw<Entry & { version: number }>(
    tx,
    sql`select code, label, sort, active, meta, version from value_list
        where list_key = 'color_type' order by code`,
  );
const strip = (rows: (Entry & { version: number })[]) =>
  rows.map(({ code, label, sort, active, meta }) => ({ code, label, sort, active, meta }));

const OLD_HELP =
  'Color and additives drive material cost. Describe a custom color. A stock color is the colorant Pretium uses for its stock items at that plant.';

/** The colour list, help and setting as they stood before FB-48 (migrations 0044 / 0051 seeds). */
async function preFb48(tx: Tx) {
  await tx.execute(sql`delete from value_list where list_key = 'color_type' and code = 'IN_HOUSE'`);
  await tx.execute(sql`
    update value_list as vl set label = v.label, sort = v.sort, active = true, meta = v.meta::jsonb
    from (values
      ('NATURAL', 'Natural', 10, '{}'),
      ('STOCK_WHITE', 'Stock white', 20, '{"resins":["HDPE","PP"]}'),
      ('STOCK_BLACK', 'Stock black', 30, '{"resins":["HDPE","PP"]}'),
      ('CUSTOM', 'Custom color', 40, '{"freeText":true}')
    ) as v(code, label, sort, meta)
    where vl.list_key = 'color_type' and vl.code = v.code`);
  await tx.execute(sql`
    update app_setting
      set value = jsonb_set(value - 'color_added' - 'like_item_ref', '{color_type}', to_jsonb(${OLD_HELP}::text))
      where key = 'intake_field_help'`);
  await tx.execute(sql`delete from app_setting where key = 'color_match_form_url'`);
}

const help = async (tx: Tx) =>
  (
    await raw<{ value: Record<string, string>; version: number }>(
      tx,
      sql`select value, version from app_setting where key = 'intake_field_help'`,
    )
  )[0]!;
const formSetting = async (tx: Tx) =>
  raw<{ value: unknown; description: string; provisional: boolean }>(
    tx,
    sql`select value, description, provisional from app_setting where key = 'color_match_form_url'`,
  );

const firstQuote = async (tx: Tx) =>
  (await raw<{ id: string }>(tx, sql`select id from quote order by quote_number limit 1`))[0]!.id;
const firstItem = async (tx: Tx) =>
  (await raw<{ id: string }>(tx, sql`select id from quote_item order by id limit 1`))[0]!.id;

describe('FB-48 migration (colour added, two colour choices, like item)', () => {
  it('has two backfills, three colour-list, two help and one setting statement to run', () => {
    expect(statements).toHaveLength(8);
  });

  it('adds the two columns on quote and quote_item', async () => {
    await rolledBack(async (tx) => {
      const cols = await raw<{
        table_name: string;
        column_name: string;
        data_type: string;
        is_nullable: string;
        column_default: string | null;
      }>(
        tx,
        sql`select table_name, column_name, data_type, is_nullable, column_default
            from information_schema.columns
            where table_name in ('quote', 'quote_item') and column_name in ('color_added', 'like_item_ref')
            order by table_name, column_name`,
      );
      expect(cols).toEqual([
        {
          table_name: 'quote',
          column_name: 'color_added',
          data_type: 'boolean',
          is_nullable: 'NO',
          column_default: 'false',
        },
        {
          table_name: 'quote',
          column_name: 'like_item_ref',
          data_type: 'text',
          is_nullable: 'YES',
          column_default: null,
        },
        {
          table_name: 'quote_item',
          column_name: 'color_added',
          data_type: 'boolean',
          is_nullable: 'NO',
          column_default: 'false',
        },
        {
          table_name: 'quote_item',
          column_name: 'like_item_ref',
          data_type: 'text',
          is_nullable: 'YES',
          column_default: null,
        },
      ]);
    });
  });

  it('the seed holds the new list, help and setting (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      expect(strip(await colours(tx))).toEqual([
        {
          code: 'CUSTOM',
          label: 'Custom colour',
          sort: 20,
          active: true,
          meta: { freeText: true },
        },
        {
          code: 'IN_HOUSE',
          label: 'In-house colour',
          sort: 10,
          active: true,
          meta: { likeItem: true },
        },
        { code: 'NATURAL', label: 'Natural', sort: 30, active: false, meta: {} },
        { code: 'STOCK_BLACK', label: 'Stock black', sort: 50, active: false, meta: {} },
        { code: 'STOCK_WHITE', label: 'Stock white', sort: 40, active: false, meta: {} },
      ]);
      const h = (await help(tx)).value;
      for (const key of ['color_type', 'color_added', 'like_item_ref'])
        expect(h[key]).toBe(INTAKE_FIELD_HELP[key]);
      expect(await formSetting(tx)).toEqual([
        { value: '', description: COLOR_MATCH_FORM_URL_DESCRIPTION, provisional: true },
      ]);
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seededList = strip(await colours(tx));
      const seededHelp = (await help(tx)).value;
      const seededSetting = await formSetting(tx);
      await preFb48(tx);
      const before = await help(tx);
      await runMigration(tx);
      expect(strip(await colours(tx))).toEqual(seededList);
      expect((await help(tx)).value).toEqual(seededHelp);
      expect(await formSetting(tx)).toEqual(seededSetting);
      const after = await help(tx);
      expect(after.version).toBe(before.version + 2);

      const list = await colours(tx);
      await runMigration(tx);
      expect(await colours(tx)).toEqual(list);
      expect(await help(tx)).toEqual(after);
      expect(await formSetting(tx)).toEqual(seededSetting);
    });
  });

  it('leaves an approved or Admin-edited colour entry alone', async () => {
    await rolledBack(async (tx) => {
      await preFb48(tx);
      // Approved: Stock white stays offered with its restriction.
      await tx.execute(sql`
        update value_list set approved_at = now()
        where list_key = 'color_type' and code = 'STOCK_WHITE'`);
      // Admin-edited: the Admin renamed Custom and Natural.
      await tx.execute(sql`
        update value_list set label = 'Custom (describe)', version = version + 1
        where list_key = 'color_type' and code = 'CUSTOM'`);
      await tx.execute(sql`
        update value_list set label = 'Natural (no colorant)', version = version + 1
        where list_key = 'color_type' and code = 'NATURAL'`);
      await runMigration(tx);
      const byCode = Object.fromEntries((await colours(tx)).map((e) => [e.code, e]));
      expect(byCode.STOCK_WHITE).toMatchObject({
        label: 'Stock white',
        active: true,
        meta: { resins: ['HDPE', 'PP'] },
      });
      expect(byCode.CUSTOM).toMatchObject({ label: 'Custom (describe)', sort: 40 });
      expect(byCode.NATURAL).toMatchObject({ label: 'Natural (no colorant)', active: true });
      expect(byCode.STOCK_BLACK).toMatchObject({ active: false, meta: {} });
      expect(byCode.IN_HOUSE).toMatchObject({ label: 'In-house colour', active: true });
    });
  });

  it('leaves Admin help words, an approved help row and an Admin-set link alone', async () => {
    await rolledBack(async (tx) => {
      await preFb48(tx);
      await tx.execute(sql`
        update app_setting set value = jsonb_set(value, '{color_type}', '"Our own words."'::jsonb)
          || '{"like_item_ref":"Admin words for the like item."}'::jsonb
        where key = 'intake_field_help'`);
      await tx.execute(sql`
        insert into app_setting (id, key, value, description, provisional)
        values (gen_random_uuid(), 'color_match_form_url', '"https://forms.example.test/colour"'::jsonb, 'Admin', false)`);
      await runMigration(tx);
      const h = (await help(tx)).value;
      expect(h.color_type).toBe('Our own words.');
      expect(h.like_item_ref).toBe('Admin words for the like item.');
      expect(h.color_added).toBe(INTAKE_FIELD_HELP.color_added);
      expect(await formSetting(tx)).toEqual([
        { value: 'https://forms.example.test/colour', description: 'Admin', provisional: false },
      ]);

      await preFb48(tx);
      await tx.execute(
        sql`update app_setting set approved_at = now() where key = 'intake_field_help'`,
      );
      const approved = await help(tx);
      await runMigration(tx);
      expect(await help(tx)).toEqual(approved);
    });
  });

  it('ticks "colour added" on a quote or item holding a colorant, and keeps every colour code', async () => {
    await rolledBack(async (tx) => {
      const q = await firstQuote(tx);
      const i = await firstItem(tx);
      const others = await raw<{ id: string }>(
        tx,
        sql`select id from quote where id <> ${q} order by quote_number limit 3`,
      );
      const [natural, retired, none] = others.map((o) => o.id);
      await tx.execute(
        sql`update quote set color_added = false, color_type = 'CUSTOM' where id = ${q}`,
      );
      await tx.execute(
        sql`update quote set color_added = false, color_type = 'NATURAL' where id = ${natural}`,
      );
      await tx.execute(
        sql`update quote set color_added = false, color_type = 'STOCK_BLACK' where id = ${retired}`,
      );
      await tx.execute(
        sql`update quote set color_added = false, color_type = null where id = ${none}`,
      );
      await tx.execute(
        sql`update quote_item set color_added = false, color_type = 'STOCK_WHITE' where id = ${i}`,
      );
      await runMigration(tx);
      const rows = await raw<{ id: string; color_type: string | null; color_added: boolean }>(
        tx,
        sql`select id, color_type, color_added from quote where id in (${q}, ${natural}, ${retired}, ${none})`,
      );
      const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
      expect(byId[q]).toMatchObject({ color_type: 'CUSTOM', color_added: true });
      expect(byId[natural!]).toMatchObject({ color_type: 'NATURAL', color_added: false });
      expect(byId[retired!]).toMatchObject({ color_type: 'STOCK_BLACK', color_added: true });
      expect(byId[none!]).toMatchObject({ color_type: null, color_added: false });
      expect(
        await raw(tx, sql`select color_type, color_added from quote_item where id = ${i}`),
      ).toEqual([{ color_type: 'STOCK_WHITE', color_added: true }]);
    });
  });

  it('a database with no config yet is untouched (the seed inserts the same rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from value_list where list_key = 'color_type'`);
      await tx.execute(sql`delete from app_setting`);
      await runMigration(tx);
      expect(await colours(tx)).toEqual([]);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
    });
  });
});
