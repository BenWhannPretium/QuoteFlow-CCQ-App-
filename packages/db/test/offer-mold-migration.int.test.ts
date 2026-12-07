import { readdirSync, readFileSync } from 'node:fs';

import { MODEL_SUMMARY_TEMPLATES_SEED } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { MODEL_SUMMARY_TEMPLATES_0067 } from './model-summary-history';
import type { Tx } from '../src/client';

/**
 * 0070 in existing environments: the ERF costing map gains the offer letter Molds cells (Customer Funded,
 * `Summary!V23:X23`, `offer_mold_charge` for items 1 to 3, proposed) where the business has not approved
 * the setting and no Admin has edited it; a re-run changes nothing; an approved or edited map is left alone.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its statement
 * in a rolled-back transaction from the state FB-40 (0067) left.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_offer_letter_workbook_mold.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const statements = MIGRATION.split('--> statement-breakpoint').filter((s) => {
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
const templates = async (tx: Tx) =>
  (
    await raw<{ value: unknown; version: number }>(
      tx,
      sql`select value, version from app_setting where key = 'model_summary_templates'`,
    )
  )[0]!;
const json = <T>(v: T): unknown => JSON.parse(JSON.stringify(v));

/** The map as FB-40 (0067) left it: switched on, with its variants, no Molds cells. */
const at0067 = (tx: Tx) =>
  tx.execute(
    sql`update app_setting set value = ${JSON.stringify(MODEL_SUMMARY_TEMPLATES_0067)}::jsonb
        where key = 'model_summary_templates'`,
  );

describe('0070: the offer letter Molds cells of the ERF costing map', () => {
  it('is one guarded update', () => {
    expect(statements).toHaveLength(1);
    expect(MIGRATION).toMatch(/"approved_at" IS NULL AND s\."version" = 1/);
  });

  it('the seed maps Customer Funded V23, W23 and X23 to items 1, 2 and 3, proposed', () => {
    const erf = MODEL_SUMMARY_TEMPLATES_SEED.find(
      (t) => t.templateId === 'erf_costing_pre_makeover',
    )!;
    expect(
      erf.fields
        .filter((f) => f.key === 'offer_mold_charge')
        .map((f) => [f.sheet, f.ref, f.itemNo, f.unit, f.proposed]),
    ).toEqual([
      ['Summary', 'V23', 1, 'usd', true],
      ['Summary', 'W23', 2, 'usd', true],
      ['Summary', 'X23', 3, 'usd', true],
    ]);
  });

  it('brings an FB-40 environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      await at0067(tx);
      expect((await templates(tx)).value).toEqual(MODEL_SUMMARY_TEMPLATES_0067);
      for (let run = 0; run < 2; run++) {
        await runMigration(tx);
        expect((await templates(tx)).value).toEqual(json(MODEL_SUMMARY_TEMPLATES_SEED));
      }
    });
  });

  it('leaves an approved or Admin-edited costing map alone', async () => {
    await rolledBack(async (tx) => {
      await at0067(tx);
      await tx.execute(
        sql`update app_setting set version = 2 where key = 'model_summary_templates'`,
      );
      await runMigration(tx);
      expect((await templates(tx)).value).toEqual(MODEL_SUMMARY_TEMPLATES_0067);
      await tx.execute(
        sql`update app_setting set version = 1, approved_at = now() where key = 'model_summary_templates'`,
      );
      await runMigration(tx);
      expect((await templates(tx)).value).toEqual(MODEL_SUMMARY_TEMPLATES_0067);
    });
  });
});
