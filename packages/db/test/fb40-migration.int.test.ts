import { readdirSync, readFileSync } from 'node:fs';

import { MODEL_SUMMARY_TEMPLATES_SEED, PERMISSION_MATRIX } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import {
  FB40_DESCRIPTION_PHRASE,
  MODEL_SUMMARY_TEMPLATES_0048,
  MODEL_SUMMARY_TEMPLATES_0067,
  PRE_FB40_DESCRIPTION_PHRASE,
} from './model-summary-history';
import { COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_DESCRIPTION } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-40 (N1204-01, provisional) in existing environments.
 *
 * - model_summary.read_no (integer, 1 for every existing row) and the unique (attachment_id, read_no)
 *   in place of one summary per version; model_summary_field.variant_col / variant_label (text).
 * - quote_item_costing_variant: RLS on and forced, insert-only for the app (no UPDATE or DELETE), and
 *   model_summary still write-once.
 * - quoting.chooseCostingColumn passes the regenerated CHECK lists.
 * - The setting costing_column_first_choice_after_g3 (true, provisional, word for word as the seed) and
 *   the three role rows are added; the costing map is switched on with its variant columns where the
 *   business has not approved it and no Admin has edited it; a re-run changes nothing; a database with
 *   no config is untouched (the seed inserts the same rows).
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statements in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb40_costing_variants.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- ── FB-40 (hand-written)'));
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

const KEY = 'costing_column_first_choice_after_g3';
const setting = async (tx: Tx) =>
  raw<{ value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select value, description, provisional, version from app_setting where key = ${KEY}`,
  );
const roleRows = async (tx: Tx) =>
  raw<{ role: string; qualifier: unknown; provisional: boolean }>(
    tx,
    sql`select role, qualifier, provisional from role_permission
        where permission = 'quoting.chooseCostingColumn' order by role`,
  );
const templates = async (tx: Tx) =>
  (
    await raw<{ value: unknown; description: string }>(
      tx,
      sql`select value, description from app_setting where key = 'model_summary_templates'`,
    )
  )[0]!;

const json = <T>(v: T): unknown => JSON.parse(JSON.stringify(v));

/** Before FB-40: no setting, no role rows, the FB-20 costing map (inactive) and its description. */
async function preFb40(tx: Tx) {
  await tx.execute(sql`delete from app_setting where key = ${KEY}`);
  await tx.execute(
    sql`delete from role_permission where permission = 'quoting.chooseCostingColumn'`,
  );
  await tx.execute(
    sql`update app_setting set value = ${JSON.stringify(MODEL_SUMMARY_TEMPLATES_0048)}::jsonb,
          description = replace(description, ${FB40_DESCRIPTION_PHRASE}, ${PRE_FB40_DESCRIPTION_PHRASE}),
          version = 1, approved_at = null
        where key = 'model_summary_templates'`,
  );
}

describe('FB-40 migration (costing variants, read again, costing column per item)', () => {
  it('has the setting insert, the role_permission insert and the two guarded updates to run', () => {
    expect(statements).toHaveLength(4);
  });

  it('adds read_no (1 for existing rows), maps_key, the variant columns and the unique per read', async () => {
    const cols = await raw<{
      table_name: string;
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      db as never,
      sql`select table_name, column_name, data_type, is_nullable, column_default
          from information_schema.columns
          where (table_name, column_name) in (('model_summary', 'read_no'), ('model_summary', 'maps_key'),
            ('model_summary_field', 'variant_col'), ('model_summary_field', 'variant_label'))
          order by table_name, column_name`,
    );
    expect(cols).toEqual([
      {
        table_name: 'model_summary',
        column_name: 'maps_key',
        data_type: 'text',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        table_name: 'model_summary',
        column_name: 'read_no',
        data_type: 'integer',
        is_nullable: 'NO',
        column_default: '1',
      },
      {
        table_name: 'model_summary_field',
        column_name: 'variant_col',
        data_type: 'text',
        is_nullable: 'YES',
        column_default: null,
      },
      {
        table_name: 'model_summary_field',
        column_name: 'variant_label',
        data_type: 'text',
        is_nullable: 'YES',
        column_default: null,
      },
    ]);
    const uniques = await raw<{ conname: string; def: string }>(
      db as never,
      sql`select conname, pg_get_constraintdef(oid) as def from pg_constraint
          where conrelid = 'model_summary'::regclass and contype = 'u' order by conname`,
    );
    expect(uniques).toEqual([
      {
        conname: 'model_summary_attachment_read_no_unique',
        def: 'UNIQUE (attachment_id, read_no)',
      },
    ]);
  });

  it('quote_item_costing_variant: RLS forced; the app may insert and select, never update or delete', async () => {
    const [t] = await raw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      db as never,
      sql`select relrowsecurity, relforcerowsecurity from pg_class
          where relname = 'quote_item_costing_variant'`,
    );
    expect(t).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const privs = await raw<{ table_name: string; privilege_type: string }>(
      db as never,
      sql`select table_name, privilege_type from information_schema.role_table_grants
          where grantee = 'ccq_app'
            and table_name in ('quote_item_costing_variant', 'model_summary', 'model_summary_field')
          order by table_name, privilege_type`,
    );
    for (const table of ['quote_item_costing_variant', 'model_summary', 'model_summary_field']) {
      const mine = privs.filter((p) => p.table_name === table).map((p) => p.privilege_type);
      expect(mine, table).toEqual(expect.arrayContaining(['INSERT', 'SELECT']));
      expect(mine, table).not.toContain('UPDATE');
      expect(mine, table).not.toContain('DELETE');
      expect(mine, table).not.toContain('TRUNCATE');
    }
    expect(MIGRATION).toMatch(
      /REVOKE UPDATE, DELETE, TRUNCATE ON "quote_item_costing_variant" FROM ccq_app/,
    );
  });

  it('the seed holds the setting, the matrix rows and the switched-on costing map (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      expect(await setting(tx)).toEqual([
        {
          value: true,
          description: COSTING_COLUMN_FIRST_CHOICE_AFTER_G3_DESCRIPTION,
          provisional: true,
          version: 1,
        },
      ]);
      const rows = await roleRows(tx);
      expect(rows.map((r) => r.role)).toEqual(
        Object.keys(PERMISSION_MATRIX['quoting.chooseCostingColumn']).sort(),
      );
      expect(rows.every((r) => r.provisional && r.qualifier === null)).toBe(true);
      const t = await templates(tx);
      expect(t.value).toEqual(json(MODEL_SUMMARY_TEMPLATES_SEED));
      expect(t.description).toContain(FB40_DESCRIPTION_PHRASE);
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = {
        setting: await setting(tx),
        rows: (await roleRows(tx)).map((r) => r.role),
        templates: await templates(tx),
      };
      await preFb40(tx);
      expect(await setting(tx)).toEqual([]);
      expect((await templates(tx)).value).toEqual(MODEL_SUMMARY_TEMPLATES_0048);
      for (let run = 0; run < 2; run++) {
        await runMigration(tx);
        expect(await setting(tx)).toEqual(seeded.setting);
        expect((await roleRows(tx)).map((r) => r.role)).toEqual(seeded.rows);
        // 0070 later adds the offer letter Molds cells: 0067 alone brings the map to its own state.
        expect((await templates(tx)).value).toEqual(MODEL_SUMMARY_TEMPLATES_0067);
        expect((await templates(tx)).description).toEqual(seeded.templates.description);
      }
    });
  });

  it('leaves an approved or Admin-edited costing map, and an existing setting, alone', async () => {
    await rolledBack(async (tx) => {
      await preFb40(tx);
      await tx.execute(
        sql`update app_setting set version = 2 where key = 'model_summary_templates'`,
      );
      await tx.execute(
        sql`insert into app_setting (id, key, value, description, provisional)
            values (gen_random_uuid(), ${KEY}, 'false'::jsonb, 'set by an Admin', false)`,
      );
      await runMigration(tx);
      expect((await templates(tx)).value).toEqual(MODEL_SUMMARY_TEMPLATES_0048);
      expect((await templates(tx)).description).toContain(PRE_FB40_DESCRIPTION_PHRASE);
      expect((await setting(tx))[0]).toMatchObject({
        value: false,
        description: 'set by an Admin',
      });
      await tx.execute(
        sql`update app_setting set version = 1, approved_at = now() where key = 'model_summary_templates'`,
      );
      await runMigration(tx);
      expect((await templates(tx)).value).toEqual(MODEL_SUMMARY_TEMPLATES_0048);
    });
  });

  it('keeps every other map as it is (an Admin-added map survives the switch-on)', async () => {
    await rolledBack(async (tx) => {
      await preFb40(tx);
      const extra = {
        ...(MODEL_SUMMARY_TEMPLATES_SEED[0] as object),
        templateId: 'admin_added_map',
        active: false,
      };
      await tx.execute(
        sql`update app_setting set value = value || ${JSON.stringify([extra])}::jsonb
            where key = 'model_summary_templates'`,
      );
      await runMigration(tx);
      const ids = ((await templates(tx)).value as { templateId: string; active: boolean }[]).map(
        (t) => [t.templateId, t.active],
      );
      expect(ids).toEqual([
        ['payback_calculator', true],
        ['erf_costing_pre_makeover', true],
        ['admin_added_map', false],
      ]);
    });
  });

  it('on an empty database: inserts nothing (the config seed does that)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await tx.execute(sql`delete from role_permission`);
      await runMigration(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
      expect(await raw(tx, sql`select 1 from role_permission`)).toEqual([]);
    });
  });
});
