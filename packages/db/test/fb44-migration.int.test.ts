import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { CAPACITY_SIGNOFF_MIN_EVIDENCE_DESCRIPTION } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-44 (N1204-27, provisional) in existing environments.
 *
 * - No schema change: one setting, capacity_signoff_min_evidence_per_item (1), provisional and word for
 *   word as the seed.
 * - Inserted only where absent; an Admin-edited row is left alone; a re-run changes nothing; a database
 *   with no config yet is untouched (the seed inserts the same row). No sign-off is touched.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statement in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb44_capacity_evidence.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- FB-44: data.'));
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

const KEY = 'capacity_signoff_min_evidence_per_item';
const setting = async (tx: Tx) =>
  raw<{ key: string; value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select key, value, description, provisional, version from app_setting where key = ${KEY}`,
  );

describe('FB-44 migration (capacity evidence before a capacity approval)', () => {
  it('has one settings insert to run, and touches no sign-off', () => {
    expect(statements).toHaveLength(1);
    // The SQL, not its comments (which say that nothing here reads or writes eng_review).
    expect(MIGRATION.replace(/--.*$/gm, '')).not.toMatch(/eng_review/i);
  });

  it('the seed holds the setting, 1, provisional (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      expect(await setting(tx)).toEqual([
        {
          key: KEY,
          value: 1,
          description: CAPACITY_SIGNOFF_MIN_EVIDENCE_DESCRIPTION,
          provisional: true,
          version: 1,
        },
      ]);
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = await setting(tx);
      await tx.execute(sql`delete from app_setting where key = ${KEY}`);
      expect(await setting(tx)).toEqual([]);
      await runMigration(tx);
      expect(await setting(tx)).toEqual(seeded);
      await runMigration(tx);
      expect(await setting(tx)).toEqual(seeded);
    });
  });

  it('leaves an Admin-edited row alone', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '0'::jsonb, provisional = false, version = version + 1
            where key = ${KEY}`,
      );
      await runMigration(tx);
      expect(await setting(tx)).toEqual([
        expect.objectContaining({ key: KEY, value: 0, provisional: false, version: 2 }),
      ]);
    });
  });

  it('a database with no config yet is untouched (the seed inserts the same row)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await runMigration(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
    });
  });
});
