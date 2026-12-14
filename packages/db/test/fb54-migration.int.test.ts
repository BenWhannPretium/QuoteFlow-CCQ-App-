import { readdirSync, readFileSync } from 'node:fs';

import { ERF_COSTING_TEMPLATE_SEED } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { FINAL_REVIEW_PRICE_CHECK_ENABLED_DESCRIPTION } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-54 Part A (N1210-05) in existing environments, from its one migration: the setting
 * `final_review_price_check_enabled`, OFF and provisional, inserted only where absent. An Admin-edited or
 * approved row is left alone, a re-run changes nothing, and a database with no config yet is untouched (the
 * seed inserts the same row). The costing map is not touched: the floor and target cells stay unmapped.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb54_price_check.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const KEY = 'final_review_price_check_enabled';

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
const run = async (tx: Tx) => {
  for (const s of MIGRATION.split('--> statement-breakpoint').filter(
    (x) => x.replace(/--.*$/gm, '').trim() !== '',
  )) {
    await tx.execute(sql.raw(s));
  }
};
const setting = (tx: Tx) =>
  raw<{ value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select value, description, provisional, version from app_setting where key = ${KEY}`,
  );
const SEEDED = {
  value: false,
  description: FINAL_REVIEW_PRICE_CHECK_ENABLED_DESCRIPTION,
  provisional: true,
  version: 1,
};

describe('FB-54 migration (the Final Review price check switch)', () => {
  it('changes no schema and drops, truncates, deletes or updates nothing', () => {
    expect(MIGRATION).not.toMatch(/\b(DROP|TRUNCATE|ALTER|CREATE)\b/);
    expect(MIGRATION).not.toMatch(/\b(DELETE\s+FROM|UPDATE)\b/i);
    // The costing map is left as it is (no floor or target cell is mapped).
    expect(MIGRATION).not.toMatch(/model_summary_templates/);
    expect((ERF_COSTING_TEMPLATE_SEED.variants?.fields ?? []).map((f) => f.key)).not.toContain(
      'floor_price',
    );
  });

  it('the seed and the migration hold the same row (off, provisional)', async () => {
    expect(await setting(db as never)).toEqual([SEEDED]);
    expect(MIGRATION).toContain(FINAL_REVIEW_PRICE_CHECK_ENABLED_DESCRIPTION.replace(/'/g, "''"));
  });

  it('adds the setting only where absent; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting where key = ${KEY}`);
      await run(tx);
      expect(await setting(tx)).toEqual([SEEDED]);
      await run(tx);
      expect(await setting(tx)).toEqual([SEEDED]);
    });
  });

  it('an Admin-edited or approved row is left alone', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = 'true'::jsonb, version = 2, approved_at = now() where key = ${KEY}`,
      );
      await run(tx);
      expect((await setting(tx))[0]).toMatchObject({ value: true, version: 2 });
    });
  });

  it('a database with no config yet is untouched (the seed inserts the row)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await run(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
    });
  });
});
