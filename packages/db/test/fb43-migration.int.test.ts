import { readdirSync, readFileSync } from 'node:fs';

import { ENG_COPY_FROM_ITEM_SEED } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import {
  ENG_COPY_FROM_ITEM_DESCRIPTION,
  ENG_COPY_FROM_ITEM_DESCRIPTION_FB43,
} from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-43 (N1204-20, "Copy from Item N"; provisional, waits on Engineering) in existing environments.
 *
 * - The setting `eng_copy_from_item_fields` is added only where it is absent, provisional, word for word as
 *   the seed (plant, machine type, machine platform).
 * - An Admin-edited row (or one the business approved) is left alone; a re-run changes nothing; a database
 *   with no config yet is untouched (the seed inserts the same row).
 * - Nothing else: FB-43 drops and deprecates nothing (attachment.quote_item_id and quote_item_drawing stay).
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statement in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb43_copy_from_item.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const statements = MIGRATION.split('--> statement-breakpoint').filter((s) => {
  const body = s.replace(/--.*$/gm, '').trim();
  return body !== '';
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

const KEY = 'eng_copy_from_item_fields';
const setting = async (tx: Tx) =>
  raw<{ value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select value, description, provisional, version from app_setting where key = ${KEY}`,
  );

/** Before FB-43: no such setting. */
const preFb43 = (tx: Tx) => tx.execute(sql`delete from app_setting where key = ${KEY}`);

describe('FB-43 migration (copy from another item)', () => {
  it('is one settings insert, and changes no schema', () => {
    expect(statements).toHaveLength(1);
    expect(statements[0]!.replace(/--.*$/gm, '').trim()).toMatch(/^INSERT INTO "app_setting"/);
    expect(MIGRATION).not.toMatch(/\b(DROP|ALTER|TRUNCATE|DELETE)\b/);
  });

  it('the seed and the migration hold the same row', async () => {
    const [row] = await setting(db as never);
    expect(row).toMatchObject({
      value: [...ENG_COPY_FROM_ITEM_SEED],
      description: ENG_COPY_FROM_ITEM_DESCRIPTION,
      provisional: true,
    });
  });

  it('adds the setting where it is absent, provisional, word for word as the seed', async () => {
    await rolledBack(async (tx) => {
      await preFb43(tx);
      expect(await setting(tx)).toEqual([]);
      await runMigration(tx);
      expect(await setting(tx)).toEqual([
        {
          value: ['plant_code', 'machine_type', 'machine_platform'],
          // FB-45 rewords it afterwards (0073); 0065 inserts FB-43's words.
          description: ENG_COPY_FROM_ITEM_DESCRIPTION_FB43,
          provisional: true,
          version: 1,
        },
      ]);
      // A re-run changes nothing.
      await runMigration(tx);
      expect(await setting(tx)).toHaveLength(1);
      expect((await setting(tx))[0]!.version).toBe(1);
    });
  });

  it('leaves an Admin-edited or approved row alone', async () => {
    await rolledBack(async (tx) => {
      await preFb43(tx);
      await runMigration(tx);
      await tx.execute(
        sql`update app_setting set value = '[]'::jsonb, version = version + 1 where key = ${KEY}`,
      );
      await runMigration(tx);
      expect((await setting(tx))[0]).toMatchObject({ value: [], version: 2 });
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '["plant_code"]'::jsonb, provisional = false, approved_at = now()
            where key = ${KEY}`,
      );
      await runMigration(tx);
      expect((await setting(tx))[0]).toMatchObject({ value: ['plant_code'], provisional: false });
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
