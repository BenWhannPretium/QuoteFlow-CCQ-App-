import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import {
  FINAL_REVIEW_HIDDEN_WARNINGS_DESCRIPTION,
  LEGAL_REVIEW_TOOLING_COMMITMENT_ANSWER_DESCRIPTION,
} from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-41 (N1204-04, N1204-06, provisional) in existing environments.
 *
 * - No schema change: two settings, final_review_hidden_warnings (the three warnings) and
 *   legal_review_tooling_commitment_answer ("yes"), provisional and word for word as the seed.
 * - Each is inserted only where absent; an Admin-edited row is left alone; a re-run changes nothing; a
 *   database with no config yet is untouched (the seed inserts the same rows).
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statement in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb41_final_review_settings.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- FB-41: data.'));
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

const HIDDEN = 'final_review_hidden_warnings';
const ANSWER = 'legal_review_tooling_commitment_answer';
const settings = async (tx: Tx) =>
  raw<{ key: string; value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select key, value, description, provisional, version from app_setting
        where key in (${HIDDEN}, ${ANSWER}) order by key`,
  );

/** Before FB-41: neither setting. */
async function preFb41(tx: Tx) {
  await tx.execute(sql`delete from app_setting where key in (${HIDDEN}, ${ANSWER})`);
}

describe('FB-41 migration (Final Review warnings, the Legal trigger answer)', () => {
  it('has one settings insert to run', () => {
    expect(statements).toHaveLength(1);
  });

  it('the seed holds both settings, provisional (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      expect(await settings(tx)).toEqual([
        {
          key: HIDDEN,
          value: ['TERMS_NOT_CHECKED', 'G2_CAPITAL_REQUIRED', 'CAPITAL_PENDING'],
          description: FINAL_REVIEW_HIDDEN_WARNINGS_DESCRIPTION,
          provisional: true,
          version: 1,
        },
        {
          key: ANSWER,
          value: 'yes',
          description: LEGAL_REVIEW_TOOLING_COMMITMENT_ANSWER_DESCRIPTION,
          provisional: true,
          version: 1,
        },
      ]);
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = await settings(tx);
      await preFb41(tx);
      expect(await settings(tx)).toEqual([]);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
    });
  });

  it('inserts only the one that is absent', async () => {
    await rolledBack(async (tx) => {
      const seeded = await settings(tx);
      await tx.execute(sql`delete from app_setting where key = ${ANSWER}`);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
    });
  });

  it('leaves an Admin-edited row alone', async () => {
    await rolledBack(async (tx) => {
      await preFb41(tx);
      await runMigration(tx);
      await tx.execute(
        sql`update app_setting set value = '[]'::jsonb, version = version + 1 where key = ${HIDDEN}`,
      );
      await tx.execute(
        sql`update app_setting set value = '"no"'::jsonb, provisional = false, version = version + 1
            where key = ${ANSWER}`,
      );
      await runMigration(tx);
      expect(await settings(tx)).toEqual([
        expect.objectContaining({ key: HIDDEN, value: [], version: 2 }),
        expect.objectContaining({ key: ANSWER, value: 'no', provisional: false, version: 2 }),
      ]);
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
