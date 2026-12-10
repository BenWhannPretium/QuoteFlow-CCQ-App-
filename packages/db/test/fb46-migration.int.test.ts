import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { DEPTH_HELP_FB46, ENG_LIKE_ITEM_MAX_LENGTH_DESCRIPTION } from '../seeds/config/settings';
import { valueListRows } from '../seeds/config/value-lists';
import type { Tx } from '../src/client';

/**
 * FB-46 (N1208-02 to N1208-06) in existing environments, from the bundle's migration (0073, FB-45 and FB-46):
 *
 * - `eng_review.color_letdown_pct` numeric(5,2) and `eng_review.like_item_note` text, both optional, with
 *   their check (0 to 100; at most 2000 characters, the setting limits it further).
 * - `eng_like_item_max_length` (300, provisional) added only where absent; an Admin-edited row is left alone.
 * - Resin "MDPE (HDPE / LDPE blend)" added, provisional, only where absent and where no other resin row
 *   already names MDPE; the owner-approved rows are untouched.
 * - The engineer suggestion's polyolefin fallback gains MDPE only while it is the seed's and unedited.
 * - The help under Depth is added only where the key is absent and the help is unapproved.
 * - A re-run changes nothing; a database with no config yet is untouched (the seed inserts the rows).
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

const LIKE = 'eng_like_item_max_length';
const RULES = 'engineering_assignment_rules';
const HELP = 'intake_field_help';
const setting = async (tx: Tx, key: string) =>
  raw<{ value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select value, description, provisional, version from app_setting where key = ${key}`,
  );
const resins = async (tx: Tx) =>
  raw<{
    code: string;
    label: string;
    active: boolean;
    provisional: boolean;
    approved_at: Date | null;
  }>(
    tx,
    sql`select code, label, active, provisional, approved_at from value_list where list_key = 'resin' order by code`,
  );
const polyolefinRule = async (tx: Tx) =>
  ((await setting(tx, RULES))[0]?.value as { rules: { resins: string[] }[] }).rules[3]!.resins;
const depthHelp = async (tx: Tx) =>
  ((await setting(tx, HELP))[0]?.value as Record<string, string>).depth_mm;

describe('FB-46 migration (engineering and intake fields)', () => {
  it('adds two nullable columns of mirror-safe types and their check', async () => {
    const cols = await raw<{
      column_name: string;
      data_type: string;
      numeric_precision: number | null;
      numeric_scale: number | null;
      is_nullable: string;
    }>(
      db as never,
      sql`select column_name, data_type, numeric_precision, numeric_scale, is_nullable
          from information_schema.columns
          where table_name = 'eng_review' and column_name in ('color_letdown_pct', 'like_item_note')
          order by column_name`,
    );
    expect(cols).toEqual([
      {
        column_name: 'color_letdown_pct',
        data_type: 'numeric',
        numeric_precision: 5,
        numeric_scale: 2,
        is_nullable: 'YES',
      },
      {
        column_name: 'like_item_note',
        data_type: 'text',
        numeric_precision: null,
        numeric_scale: null,
        is_nullable: 'YES',
      },
    ]);
    await rolledBack(async (tx) => {
      const [row] = await raw<{ id: string }>(tx, sql`select id from eng_review limit 1`);
      await expect(
        tx.execute(sql`update eng_review set color_letdown_pct = 100.01 where id = ${row!.id}`),
      ).rejects.toMatchObject({ cause: { constraint_name: 'eng_review_fb46_check' } });
    });
    await rolledBack(async (tx) => {
      const [row] = await raw<{ id: string }>(tx, sql`select id from eng_review limit 1`);
      await expect(
        tx.execute(
          sql`update eng_review set like_item_note = ${'x'.repeat(2001)} where id = ${row!.id}`,
        ),
      ).rejects.toMatchObject({ cause: { constraint_name: 'eng_review_fb46_check' } });
    });
  });

  it('the seed and the migration hold the same rows', async () => {
    expect(await setting(db as never, LIKE)).toEqual([
      {
        value: 300,
        description: ENG_LIKE_ITEM_MAX_LENGTH_DESCRIPTION,
        provisional: true,
        version: 1,
      },
    ]);
    expect(MIGRATION).toContain(ENG_LIKE_ITEM_MAX_LENGTH_DESCRIPTION.replace(/'/g, "''"));
    const seeded = valueListRows().find((r) => r.listKey === 'resin' && r.code === 'MDPE')!;
    expect(seeded).toMatchObject({
      label: 'MDPE (HDPE / LDPE blend)',
      active: true,
      provisional: true,
    });
    expect(seeded).not.toHaveProperty('approvedAt');
    expect(MIGRATION).toContain(`'resin', 'MDPE', '${seeded.label}'`);
    expect(MIGRATION).toContain(DEPTH_HELP_FB46);
    expect(await depthHelp(db as never)).toBe(DEPTH_HELP_FB46);
    expect(await polyolefinRule(db as never)).toEqual(['HDPE', 'PP', 'LDPE', 'MDPE']);
  });

  it('adds the like-item limit only where absent and leaves an Admin-edited row alone', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting where key = ${LIKE}`);
      await runMigration(tx);
      expect((await setting(tx, LIKE))[0]).toMatchObject({
        value: 300,
        provisional: true,
        version: 1,
      });
      await runMigration(tx);
      expect(await setting(tx, LIKE)).toHaveLength(1);
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '500'::jsonb, version = 2 where key = ${LIKE}`,
      );
      await runMigration(tx);
      expect((await setting(tx, LIKE))[0]).toMatchObject({ value: 500, version: 2 });
    });
  });

  it('adds MDPE only where absent, leaves the approved resins alone, and respects an Admin’s own MDPE entry', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from value_list where list_key = 'resin' and code = 'MDPE'`);
      const before = (await resins(tx)).filter((r) => r.code !== 'MDPE');
      await runMigration(tx);
      const after = await resins(tx);
      expect(after.find((r) => r.code === 'MDPE')).toMatchObject({
        label: 'MDPE (HDPE / LDPE blend)',
        active: true,
        provisional: true,
        approved_at: null,
      });
      // The owner-approved rows are exactly as they were.
      expect(after.filter((r) => r.code !== 'MDPE')).toEqual(before);
      await runMigration(tx);
      expect((await resins(tx)).filter((r) => r.code === 'MDPE')).toHaveLength(1);
    });
    await rolledBack(async (tx) => {
      // An Admin already added the blend under a code of their own: no second entry.
      await tx.execute(sql`delete from value_list where list_key = 'resin' and code = 'MDPE'`);
      await tx.execute(
        sql`insert into value_list (id, list_key, code, label, sort, active, meta, provisional, version)
            values (gen_random_uuid(), 'resin', 'BLEND_HL', 'MDPE blend', 70, true, '{}'::jsonb, true, 2)`,
      );
      await runMigration(tx);
      expect((await resins(tx)).map((r) => r.code)).not.toContain('MDPE');
    });
    await rolledBack(async (tx) => {
      // An Admin deactivated MDPE: the migration leaves it off.
      await tx.execute(
        sql`update value_list set active = false, version = version + 1 where list_key = 'resin' and code = 'MDPE'`,
      );
      await runMigration(tx);
      expect((await resins(tx)).find((r) => r.code === 'MDPE')?.active).toBe(false);
    });
  });

  it('adds MDPE to the polyolefin fallback only while the rule is the seed’s and unedited', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = jsonb_set(value, '{rules,3,resins}', '["HDPE","PP","LDPE"]'::jsonb)
            where key = ${RULES}`,
      );
      await runMigration(tx);
      expect(await polyolefinRule(tx)).toEqual(['HDPE', 'PP', 'LDPE', 'MDPE']);
      await runMigration(tx);
      expect(await polyolefinRule(tx)).toEqual(['HDPE', 'PP', 'LDPE', 'MDPE']);
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = jsonb_set(value, '{rules,3,resins}', '["HDPE","PP","LDPE"]'::jsonb),
              version = 2 where key = ${RULES}`,
      );
      await runMigration(tx);
      expect(await polyolefinRule(tx)).toEqual(['HDPE', 'PP', 'LDPE']);
    });
  });

  it('adds the Depth help only where absent and unapproved; an Admin’s own words win', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`update app_setting set value = value - 'depth_mm' where key = ${HELP}`);
      await runMigration(tx);
      expect(await depthHelp(tx)).toBe(DEPTH_HELP_FB46);
      const v = (await setting(tx, HELP))[0]!.version;
      await runMigration(tx);
      expect((await setting(tx, HELP))[0]!.version).toBe(v);
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = value || '{"depth_mm":"Front to back."}'::jsonb where key = ${HELP}`,
      );
      await runMigration(tx);
      expect(await depthHelp(tx)).toBe('Front to back.');
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = value - 'depth_mm', approved_at = now() where key = ${HELP}`,
      );
      await runMigration(tx);
      expect(await depthHelp(tx)).toBeUndefined();
    });
  });

  it('a database with no config yet is untouched (the seed inserts the same rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await tx.execute(sql`delete from value_list where list_key = 'resin'`);
      await runMigration(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
      expect(await resins(tx)).toEqual([]);
    });
  });
});
