import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { FB58_SETTINGS } from '../seeds/config/settings';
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
const settingsOf = (keys: readonly string[]) => async (tx: Tx) =>
  raw<SettingRow>(
    tx,
    sql`select key, value, description, provisional, version from app_setting
        where key in (${sql.join(
          keys.map((k) => sql`${k}`),
          sql`, `,
        )})
        order by key`,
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
          .sort((a, b) => a.key.localeCompare(b.key))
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
