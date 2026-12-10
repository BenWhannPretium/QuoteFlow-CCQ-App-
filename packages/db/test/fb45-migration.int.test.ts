import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import {
  BUDGETARY_CAPITAL_BASIS_DESCRIPTION,
  ENG_COPY_FROM_ITEM_DESCRIPTION,
  ENG_COPY_FROM_ITEM_DESCRIPTION_FB43,
} from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-45 (N1208-01, N1208-21) in existing environments, from the bundle's migration (0073, FB-45 and FB-46):
 *
 * - `budgetary_capital_basis` is added only where absent (project_total, provisional, word for word as the
 *   seed); an Admin-edited or approved row is left alone.
 * - "Copy from Item N" no longer lists the typed figure: the value and the words change on a row nobody
 *   has edited; an Admin-edited row is left alone.
 * - The G2 Advance help says to save the cost estimate, only while it is the seed's words and unapproved.
 * - Backfill: an item with cost lines gets the basis's figure; an item with none keeps what it holds.
 * - A re-run changes nothing; a database with no config yet is untouched (the seed inserts the rows).
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs the
 * migration in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb45_46_engineering.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const statements = MIGRATION.split('--> statement-breakpoint').filter(
  (s) => s.replace(/--.*$/gm, '').trim() !== '',
);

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

const BASIS = 'budgetary_capital_basis';
const COPY = 'eng_copy_from_item_fields';
const setting = async (tx: Tx, key: string) =>
  raw<{ value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select value, description, provisional, version from app_setting where key = ${key}`,
  );
const OLD_G2_HELP =
  'The solution is feasible: the quote goes to Quoting. Needs the solution fields, capacity evidence, the capacity sign-off and the preliminary capital figure (enter $0 when no capital is needed). When capital is needed, upload the equipment BOM first; Pricing then confirms capital readiness.';
const g2Help = async (tx: Tx) =>
  (
    await raw<{ help_text: string }>(
      tx,
      sql`select help_text from gate_outcome_definition where gate_key = 'G2' and key = 'proceed'`,
    )
  ).map((r) => r.help_text);

/** Two items with a review row, their figures set as an environment had them before FB-45. */
async function twoItems(tx: Tx) {
  const rows = await raw<{ quote_id: string; quote_item_id: string; created_by: string }>(
    tx,
    sql`select quote_id, quote_item_id, created_by from eng_review where quote_item_id is not null
        order by id limit 2`,
  );
  expect(rows).toHaveLength(2);
  await tx.execute(sql`delete from eng_cost_line`);
  await tx.execute(sql`update eng_review set prelim_capital_usd = 175000
                       where quote_item_id in (${rows[0]!.quote_item_id}, ${rows[1]!.quote_item_id})`);
  const line = (r: (typeof rows)[0], key: string, usd: number) =>
    tx.execute(sql`insert into eng_cost_line (id, quote_id, quote_item_id, line_key, amount_usd, created_by)
                   values (gen_random_uuid(), ${r.quote_id}, ${r.quote_item_id}, ${key}, ${usd}, ${r.created_by})`);
  // Item A: molds (customer funded in the seed) and a unit mold. Item B: no cost line.
  await line(rows[0]!, 'molds', 40_000);
  await line(rows[0]!, 'unit_mold', 12_500.5);
  const figures = async () =>
    (
      await raw<{ quote_item_id: string; prelim_capital_usd: string | null }>(
        tx,
        sql`select quote_item_id, prelim_capital_usd from eng_review
            where quote_item_id in (${rows[0]!.quote_item_id}, ${rows[1]!.quote_item_id})`,
      )
    ).reduce<Record<string, number | null>>((acc, r) => {
      acc[r.quote_item_id === rows[0]!.quote_item_id ? 'withLines' : 'without'] =
        r.prelim_capital_usd === null ? null : Number(r.prelim_capital_usd);
      return acc;
    }, {});
  return { figures, rows };
}

describe('FB-45 migration (the budgetary capital estimate from the cost lines)', () => {
  it('drops, truncates and deletes nothing', () => {
    expect(MIGRATION).not.toMatch(/\b(DROP|TRUNCATE)\b/);
    expect(MIGRATION).not.toMatch(/\bDELETE\s+FROM\b/i);
  });

  it('the seed and the migration hold the same setting rows', async () => {
    expect(await setting(db as never, BASIS)).toEqual([
      {
        value: 'project_total',
        description: BUDGETARY_CAPITAL_BASIS_DESCRIPTION,
        provisional: true,
        version: 1,
      },
    ]);
    expect((await setting(db as never, COPY))[0]?.description).toBe(ENG_COPY_FROM_ITEM_DESCRIPTION);
    expect(MIGRATION).toContain(BUDGETARY_CAPITAL_BASIS_DESCRIPTION.replace(/'/g, "''"));
    expect(MIGRATION).toContain(ENG_COPY_FROM_ITEM_DESCRIPTION.replace(/'/g, "''"));
  });

  it('adds the basis only where absent and leaves an Admin-edited or approved row alone', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting where key = ${BASIS}`);
      await runMigration(tx);
      expect(await setting(tx, BASIS)).toEqual([
        {
          value: 'project_total',
          description: BUDGETARY_CAPITAL_BASIS_DESCRIPTION,
          provisional: true,
          version: 1,
        },
      ]);
      await runMigration(tx);
      expect(await setting(tx, BASIS)).toHaveLength(1);
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '"net_cost"'::jsonb, version = 2 where key = ${BASIS}`,
      );
      await runMigration(tx);
      expect((await setting(tx, BASIS))[0]).toMatchObject({ value: 'net_cost', version: 2 });
    });
  });

  it('takes the typed figure out of "Copy from Item N" only on a row nobody has edited', async () => {
    await rolledBack(async (tx) => {
      // As FB-43 left an environment: its words, and a value listing the figure.
      await tx.execute(
        sql`update app_setting set description = ${ENG_COPY_FROM_ITEM_DESCRIPTION_FB43},
              value = '["plant_code","prelim_capital_usd"]'::jsonb where key = ${COPY}`,
      );
      await runMigration(tx);
      expect((await setting(tx, COPY))[0]).toMatchObject({
        value: ['plant_code'],
        description: ENG_COPY_FROM_ITEM_DESCRIPTION,
        version: 1,
      });
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set description = ${ENG_COPY_FROM_ITEM_DESCRIPTION_FB43},
              value = '["prelim_capital_usd"]'::jsonb, version = 3 where key = ${COPY}`,
      );
      await runMigration(tx);
      expect((await setting(tx, COPY))[0]).toMatchObject({
        value: ['prelim_capital_usd'],
        description: ENG_COPY_FROM_ITEM_DESCRIPTION_FB43,
        version: 3,
      });
    });
  });

  it('rewords the G2 Advance help only while it is the seed’s and unapproved', async () => {
    const now = await g2Help(db as never);
    expect(now.every((h) => h.includes('save') || h.includes('saved cost estimate'))).toBe(true);
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update gate_outcome_definition set help_text = ${OLD_G2_HELP} where gate_key = 'G2' and key = 'proceed'`,
      );
      await runMigration(tx);
      for (const h of await g2Help(tx)) expect(h).toContain('the saved cost estimate');
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update gate_outcome_definition set help_text = ${OLD_G2_HELP}, approved_at = now()
            where gate_key = 'G2' and key = 'proceed'`,
      );
      await runMigration(tx);
      for (const h of await g2Help(tx)) expect(h).toBe(OLD_G2_HELP);
    });
  });

  it('backfills items with cost lines from the basis; items without lines keep their figure; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const { figures, rows } = await twoItems(tx);
      const audits = () =>
        raw<{
          actor_id: string | null;
          entity: string;
          entity_id: string;
          quote_id: string;
          before: unknown;
          after: unknown;
        }>(
          tx,
          sql`select actor_id, entity, entity_id, quote_id, before, after from audit_event
              where after ->> 'source' = 'migration:0073_fb45_46_engineering'`,
        );
      expect(await audits()).toEqual([]);
      await runMigration(tx);
      expect(await figures()).toEqual({ withLines: 52_500.5, without: 175_000 });
      // Rule 3: one audit row per changed figure, by the system, old and new value.
      const [review] = await raw<{ id: string }>(
        tx,
        sql`select id from eng_review where quote_item_id = ${rows[0]!.quote_item_id}`,
      );
      expect(await audits()).toEqual([
        {
          actor_id: null,
          entity: 'eng_review',
          entity_id: review!.id,
          quote_id: rows[0]!.quote_id,
          before: { prelimCapitalUsd: 175_000 },
          after: {
            prelimCapitalUsd: 52_500.5,
            source: 'migration:0073_fb45_46_engineering',
            basis: 'project_total',
            quoteItemId: rows[0]!.quote_item_id,
          },
        },
      ]);
      // The Fabric side table gets its copy from the trigger.
      expect(
        await raw(
          tx,
          sql`select 1 from audit_event_fabric f join audit_event a on a.id = f.audit_event_id
              where a.after ->> 'source' = 'migration:0073_fb45_46_engineering'`,
        ),
      ).toHaveLength(1);
      // A re-run changes nothing and writes no audit row.
      await runMigration(tx);
      expect(await figures()).toEqual({ withLines: 52_500.5, without: 175_000 });
      expect(await audits()).toHaveLength(1);
    });
    await rolledBack(async (tx) => {
      const { figures } = await twoItems(tx);
      // net_cost leaves the customer-funded molds out.
      await tx.execute(
        sql`update app_setting set value = '"net_cost"'::jsonb where key = ${BASIS}`,
      );
      await runMigration(tx);
      expect(await figures()).toEqual({ withLines: 12_500.5, without: 175_000 });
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
