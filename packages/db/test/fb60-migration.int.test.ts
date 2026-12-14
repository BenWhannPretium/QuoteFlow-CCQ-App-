import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { FB60_SETTINGS } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-60 (N1210-23) in existing environments: the like-item finder's four settings. The migration ran in the
 * global setup (an empty database, then the seed); each test re-runs its data statements in a rolled-back
 * transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb60_like_item_finder.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');

const statements = MIGRATION.slice(MIGRATION.indexOf('-- FB-60: data.'))
  .split('--> statement-breakpoint')
  .filter((s) => /^(INSERT|UPDATE|DELETE)/i.test(s.replace(/--.*$/gm, '').trim()));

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

type SettingRow = {
  key: string;
  value: unknown;
  description: string;
  provisional: boolean;
  version: number;
};
const KEYS = FB60_SETTINGS.map((s) => s.key);
const keyList = sql.join(
  KEYS.map((k) => sql`${k}`),
  sql`, `,
);
/** Rows in byte order (COLLATE "C"): a Linux en_US collation ignores "_", Windows does not. */
const settings = (tx: Tx) =>
  raw<SettingRow>(
    tx,
    sql`select key, value, description, provisional, version from app_setting
        where key in (${keyList}) order by key collate "C"`,
  );

describe('FB-60 migration (the like-item finder)', () => {
  it('has one settings insert and touches no quote', () => {
    expect(FILE).toBeDefined();
    expect(statements).toHaveLength(1);
    expect(statements.join('\n').replace(/--.*$/gm, '')).not.toMatch(/"quote"|quote_item/);
    expect(KEYS).toEqual([
      'like_item_finder_enabled',
      'like_item_salesforce_search_enabled',
      'like_item_tolerances',
      'like_item_pricing_history_keys',
    ]);
  });

  it('the seed holds the four settings: the finder on, Salesforce off, all provisional', async () => {
    await rolledBack(async (tx) => {
      const rows = await settings(tx);
      expect(rows).toEqual(
        [...FB60_SETTINGS]
          .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
          .map((s) => ({
            key: s.key,
            value: s.value,
            description: s.description,
            provisional: true,
            version: 1,
          })),
      );
      expect(rows.find((r) => r.key === 'like_item_finder_enabled')?.value).toBe(true);
      expect(rows.find((r) => r.key === 'like_item_salesforce_search_enabled')?.value).toBe(false);
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = await settings(tx);
      await tx.execute(sql`delete from app_setting where key in (${keyList})`);
      expect(await settings(tx)).toEqual([]);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
    });
  });

  it('leaves an Admin-edited or approved row alone and inserts only the missing ones', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = 'false'::jsonb, provisional = false, version = version + 1
            where key = 'like_item_finder_enabled'`,
      );
      await tx.execute(
        sql`update app_setting set approved_at = now()
            where key = 'like_item_tolerances'`,
      );
      await tx.execute(sql`delete from app_setting where key = 'like_item_pricing_history_keys'`);
      await runMigration(tx);
      const rows = await settings(tx);
      expect(rows.find((r) => r.key === 'like_item_finder_enabled')).toMatchObject({
        value: false,
        provisional: false,
        version: 2,
      });
      expect(rows.find((r) => r.key === 'like_item_tolerances')).toMatchObject({ version: 1 });
      expect(rows.find((r) => r.key === 'like_item_pricing_history_keys')).toMatchObject({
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
