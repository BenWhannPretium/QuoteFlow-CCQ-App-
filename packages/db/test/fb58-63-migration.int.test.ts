import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { FB58_SETTINGS, FB59_SETTINGS, FB63_SETTINGS } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * Bundle F (FB-58 to FB-63) in existing environments. Each step's section of the one migration is tested on
 * its own: the statements after "-- FB-<n>: data." up to the next step's header.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs a section's
 * data statements in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb58_63_intake_help.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');

/** The data statements of one step's section. */
function section(step: string): string[] {
  const start = MIGRATION.indexOf(`-- ${step}: data.`);
  if (start === -1) return [];
  const next = MIGRATION.indexOf('-- ── FB-', start);
  const data = MIGRATION.slice(start, next === -1 ? undefined : next);
  return data.split('--> statement-breakpoint').filter((s) => {
    const body = s.replace(/--.*$/gm, '').trim();
    return body !== '' && /^(INSERT|UPDATE|DELETE)/i.test(body);
  });
}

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
const run = (statements: string[]) => async (tx: Tx) => {
  for (const s of statements) await tx.execute(sql.raw(s));
};

type SettingRow = {
  key: string;
  value: unknown;
  description: string;
  provisional: boolean;
  version: number;
};
/** Rows in byte order (COLLATE "C"): a Linux en_US collation ignores "_", Windows does not. */
const settingsOf = (keys: readonly string[]) => async (tx: Tx) =>
  raw<SettingRow>(
    tx,
    sql`select key, value, description, provisional, version from app_setting
        where key in (${sql.join(
          keys.map((k) => sql`${k}`),
          sql`, `,
        )})
        order by key collate "C"`,
  );
const deleteSettings = async (tx: Tx, keys: readonly string[]) =>
  tx.execute(
    sql`delete from app_setting where key in (${sql.join(
      keys.map((k) => sql`${k}`),
      sql`, `,
    )})`,
  );

describe('FB-58 migration (answers that raise a flag)', () => {
  const statements = section('FB-58');
  const runMigration = run(statements);
  const KEYS = FB58_SETTINGS.map((s) => s.key);
  const settings = settingsOf(KEYS);

  it('has one settings insert and touches no quote', () => {
    expect(statements).toHaveLength(1);
    expect(statements.join('\n').replace(/--.*$/gm, '')).not.toMatch(/"quote"|quote_item/);
    expect(KEYS).toEqual([
      'flagged_answers_enabled',
      'flagged_answers',
      'intake_price_basis_default',
    ]);
  });

  it('the seed holds the three settings, the switch off and no default, all provisional', async () => {
    await rolledBack(async (tx) => {
      const rows = await settings(tx);
      expect(rows).toEqual(
        [...FB58_SETTINGS]
          .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
          .map((s) => ({
            key: s.key,
            value: s.value,
            description: s.description,
            provisional: true,
            version: 1,
          })),
      );
      expect(rows.find((r) => r.key === 'flagged_answers_enabled')?.value).toBe(false);
      expect(rows.find((r) => r.key === 'intake_price_basis_default')?.value).toBeNull();
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = await settings(tx);
      await deleteSettings(tx, KEYS);
      expect(await settings(tx)).toEqual([]);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
    });
  });

  it('leaves an Admin-edited row alone and inserts only the missing ones', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = 'true'::jsonb, provisional = false, version = version + 1
            where key = 'flagged_answers_enabled'`,
      );
      await tx.execute(sql`delete from app_setting where key = 'flagged_answers'`);
      await runMigration(tx);
      const rows = await settings(tx);
      expect(rows.find((r) => r.key === 'flagged_answers_enabled')).toMatchObject({
        value: true,
        provisional: false,
        version: 2,
      });
      expect(rows.find((r) => r.key === 'flagged_answers')).toMatchObject({
        provisional: true,
        version: 1,
      });
    });
  });

  it('a database with no config yet is untouched (the seed inserts the same rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await runMigration(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
    });
  });
});

describe('FB-59 migration (customer accepts several, Other asks for words, resin wording)', () => {
  const statements = section('FB-59');
  const runMigration = run(statements);
  type ListRow = { list_key: string; code: string; label: string; meta: unknown; sort: number };
  const entries = (tx: Tx) =>
    raw<ListRow>(
      tx,
      sql`select list_key, code, label, meta - 'approvedByName' as meta, sort from value_list
          where (list_key = 'packaging_type' and code = 'FLEXIBLE')
             or (list_key in ('pack_method', 'pallet_type') and code = 'OTHER')
          order by list_key collate "C", code collate "C"`,
    );
  const help = async (tx: Tx) =>
    (
      await raw<{ value: Record<string, string> }>(
        tx,
        sql`select value from app_setting where key = 'intake_field_help'`,
      )
    )[0]!.value;
  const OLD_RESIN =
    'Pricing needs the exact material when the customer dictates it, not just "polypropylene".';
  const OLD_PACKAGING = 'How it ships (bulk, bagged, trayed) changes pack-out, labour and freight.';
  const SETTING_KEYS = FB59_SETTINGS.map((x) => x.key);
  const settings = settingsOf(SETTING_KEYS);
  const versions = (tx: Tx) =>
    raw<{ list_key: string; version: number }>(
      tx,
      sql`select list_key, version from value_list
          where list_key in ('pack_method', 'pallet_type') and code = 'OTHER' order by list_key collate "C"`,
    );
  /** The state of an environment before this migration. */
  const before = async (tx: Tx) => {
    await deleteSettings(tx, SETTING_KEYS);
    await tx.execute(
      sql`delete from value_list where list_key = 'packaging_type' and code = 'FLEXIBLE'`,
    );
    await tx.execute(
      sql`update value_list set meta = '{}'::jsonb, version = 1
          where list_key in ('pack_method', 'pallet_type') and code = 'OTHER'`,
    );
    await tx.execute(
      sql`update app_setting set value = value
            || jsonb_build_object('resin_customer_specified', ${OLD_RESIN}::text,
                                  'packaging_type', ${OLD_PACKAGING}::text)
          where key = 'intake_field_help'`,
    );
  };

  it('has two inserts and three updates, and touches no quote', () => {
    expect(statements).toHaveLength(5);
    expect(statements.join('\n').replace(/--.*$/gm, '')).not.toMatch(/"quote"|quote_item/);
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = await entries(tx);
      const seededHelp = await help(tx);
      expect(seeded).toEqual([
        {
          list_key: 'pack_method',
          code: 'OTHER',
          label: 'Other',
          meta: { freeText: true },
          sort: 50,
        },
        {
          list_key: 'packaging_type',
          code: 'FLEXIBLE',
          label: 'Customer accepts several',
          meta: { freeText: true, flexible: true },
          sort: 70,
        },
        {
          list_key: 'pallet_type',
          code: 'OTHER',
          label: 'Other',
          meta: { freeText: true },
          sort: 30,
        },
      ]);
      const seededSettings = await settings(tx);
      expect(seededSettings).toEqual(
        FB59_SETTINGS.map((x) => ({
          key: x.key,
          value: x.value,
          description: x.description,
          provisional: true,
          version: 1,
        })),
      );
      await before(tx);
      await runMigration(tx);
      expect(await entries(tx)).toEqual(seeded);
      expect(await settings(tx)).toEqual(seededSettings);
      // As 0076: a changed list entry is a new version.
      expect(await versions(tx)).toEqual([
        { list_key: 'pack_method', version: 2 },
        { list_key: 'pallet_type', version: 2 },
      ]);
      expect((await help(tx)).resin_customer_specified).toBe(seededHelp.resin_customer_specified);
      expect((await help(tx)).packaging_type).toBe(seededHelp.packaging_type);
      await runMigration(tx);
      expect(await entries(tx)).toEqual(seeded);
      expect(await help(tx)).toEqual(seededHelp);
    });
  });

  it('leaves an approved or Admin-edited entry and edited help alone', async () => {
    await rolledBack(async (tx) => {
      await before(tx);
      await tx.execute(
        sql`update value_list set approved_at = now()
            where list_key = 'pack_method' and code = 'OTHER'`,
      );
      await tx.execute(
        sql`update value_list set version = version + 1
            where list_key = 'pallet_type' and code = 'OTHER'`,
      );
      await tx.execute(
        sql`update app_setting set value = jsonb_set(value, '{packaging_type}', '"Our words"')
            where key = 'intake_field_help'`,
      );
      await runMigration(tx);
      const rows = await entries(tx);
      expect(rows.find((r) => r.list_key === 'pack_method')?.meta).toEqual({});
      expect(rows.find((r) => r.list_key === 'pallet_type')?.meta).toEqual({});
      expect(rows.find((r) => r.code === 'FLEXIBLE')).toBeDefined();
      expect((await help(tx)).packaging_type).toBe('Our words');
      // The help row was not approved, so the other wording still changed.
      expect((await help(tx)).resin_customer_specified).not.toBe(OLD_RESIN);
    });
  });

  it('leaves an existing FLEXIBLE row and an Admin-edited wording alone', async () => {
    await rolledBack(async (tx) => {
      await before(tx);
      await tx.execute(
        sql`insert into value_list (id, list_key, code, label, sort, active, meta, provisional)
            values (gen_random_uuid(), 'packaging_type', 'FLEXIBLE', 'Several ways', 5, false,
                    '{"freeText":true}'::jsonb, false)`,
      );
      await tx.execute(
        sql`insert into app_setting (id, key, value, description, provisional)
            values (gen_random_uuid(), 'offer_letter_flexible_packaging_text',
                    '"Our words"'::jsonb, 'Edited', false)`,
      );
      await runMigration(tx);
      const flexible = (await entries(tx)).find((r) => r.code === 'FLEXIBLE');
      expect(flexible).toEqual({
        list_key: 'packaging_type',
        code: 'FLEXIBLE',
        label: 'Several ways',
        meta: { freeText: true },
        sort: 5,
      });
      expect((await settings(tx))[0]).toMatchObject({ value: 'Our words', provisional: false });
    });
  });

  it('leaves approved help alone', async () => {
    await rolledBack(async (tx) => {
      await before(tx);
      await tx.execute(
        sql`update app_setting set approved_at = now() where key = 'intake_field_help'`,
      );
      await runMigration(tx);
      expect((await help(tx)).resin_customer_specified).toBe(OLD_RESIN);
      expect((await help(tx)).packaging_type).toBe(OLD_PACKAGING);
    });
  });

  it('a database with no config yet is untouched', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from value_list`);
      await tx.execute(sql`delete from app_setting`);
      await runMigration(tx);
      expect(await raw(tx, sql`select 1 from value_list`)).toEqual([]);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
    });
  });
});

describe('FB-63 migration (the glossary)', () => {
  const statements = section('FB-63');
  const runMigration = run(statements);
  const settings = settingsOf(['glossary_terms']);

  it('has one settings insert and touches no quote and no preference', () => {
    expect(statements).toHaveLength(1);
    const body = statements.join('\n').replace(/--.*$/gm, '');
    expect(body).not.toMatch(/"quote"|quote_item|user_preference/);
  });

  it('the seed holds the glossary, provisional, every term with a plain definition', async () => {
    await rolledBack(async (tx) => {
      const [row] = await settings(tx);
      expect(row).toEqual({
        key: 'glossary_terms',
        value: FB63_SETTINGS[0]!.value,
        description: FB63_SETTINGS[0]!.description,
        provisional: true,
        version: 1,
      });
      const keys = (row!.value as { key: string }[]).map((t) => t.key);
      expect(keys).toContain('outcome_capture_rate');
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = await settings(tx);
      await deleteSettings(tx, ['glossary_terms']);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
    });
  });

  it('leaves an Admin-edited glossary alone', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '[]'::jsonb, provisional = false, version = version + 1
            where key = 'glossary_terms'`,
      );
      await runMigration(tx);
      expect((await settings(tx))[0]).toMatchObject({ value: [], provisional: false, version: 2 });
    });
  });

  it('a database with no config yet is untouched', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await runMigration(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
    });
  });
});
