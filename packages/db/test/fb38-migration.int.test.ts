import { readdirSync, readFileSync } from 'node:fs';

import { PERMISSION_MATRIX } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import { asPersona, persona, pgError, raw, testDb } from './helpers';
import { FIELD_FLAG_NOTE_MAX_DESCRIPTION, FIELD_FLAGS_DESCRIPTION } from '../seeds/config/settings';
import type { Tx } from '../src/client';
import { uuidv7 } from '../src/ids';

/**
 * FB-38 (N1203-10, flag a field; provisional, switched off) in existing environments.
 *
 * - quote_field_flag: text, uuid and timestamptz only; the note's length and the cleared pair checked;
 *   row-level security enabled and forced (a quote child); the app may not delete or truncate it.
 * - quote.flagField passes the regenerated CHECK lists.
 * - The two settings (the switch OFF, the note limit 200) are added, provisional and word for word as the
 *   seed; an Admin-edited row is left alone; a re-run changes nothing; a database with no config is
 *   untouched (the seed inserts the same rows). The five role_permission rows likewise.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statements in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb38_field_flags.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- ── FB-38 (hand-written)'));
const statements = DATA.split('--> statement-breakpoint').filter((s) => {
  const body = s.replace(/--.*$/gm, '').trim();
  return body !== '' && /^(INSERT|UPDATE)/i.test(body);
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

const SETTINGS: Record<string, { value: unknown; description: string }> = {
  field_flags_enabled: { value: false, description: FIELD_FLAGS_DESCRIPTION },
  field_flag_note_max_length: { value: 200, description: FIELD_FLAG_NOTE_MAX_DESCRIPTION },
};
const KEYS = Object.keys(SETTINGS);
const IN_KEYS = sql.raw(`(${KEYS.map((k) => `'${k}'`).join(', ')})`);

const settings = async (tx: Tx) =>
  raw<{ key: string; value: unknown; description: string; provisional: boolean }>(
    tx,
    sql`select key, value, description, provisional from app_setting where key in ${IN_KEYS} order by key`,
  );
const permissionRows = async (tx: Tx) =>
  raw<{ role: string; qualifier: unknown; provisional: boolean }>(
    tx,
    sql`select role, qualifier, provisional from role_permission
        where permission = 'quote.flagField' order by role`,
  );

/** Before FB-38: none of its settings or permission rows. */
async function preFb38(tx: Tx) {
  await tx.execute(sql`delete from app_setting where key in ${IN_KEYS}`);
  await tx.execute(sql`delete from role_permission where permission = 'quote.flagField'`);
}

describe('FB-38 migration (flag a field)', () => {
  it('has a settings insert and a role_permission insert to run', () => {
    expect(statements).toHaveLength(2);
  });

  it('creates quote_field_flag with Fabric-safe columns only', async () => {
    const cols = await raw<{ column_name: string; data_type: string; is_nullable: string }>(
      db as never,
      sql`select column_name, data_type, is_nullable from information_schema.columns
          where table_name = 'quote_field_flag' order by column_name`,
    );
    expect(
      Object.fromEntries(cols.map((c) => [c.column_name, [c.data_type, c.is_nullable]])),
    ).toEqual({
      cleared_at: ['timestamp with time zone', 'YES'],
      cleared_by: ['uuid', 'YES'],
      created_at: ['timestamp with time zone', 'NO'],
      created_by: ['uuid', 'YES'],
      field_key: ['text', 'NO'],
      flagged_at: ['timestamp with time zone', 'NO'],
      flagged_by: ['uuid', 'NO'],
      gate_decision_id: ['uuid', 'YES'],
      id: ['uuid', 'NO'],
      item_key: ['text', 'YES'],
      note: ['text', 'NO'],
      quote_id: ['uuid', 'NO'],
      updated_at: ['timestamp with time zone', 'NO'],
    });
  });

  it('checks the note length and the cleared pair', async () => {
    const [q] = await raw<{ id: string; kam: string }>(
      db as never,
      sql`select id, kam_user_id as kam from quote order by quote_number limit 1`,
    );
    const insert = (tx: Tx, note: string, clearedBy: string | null, clearedAt: string | null) =>
      tx.execute(sql`insert into quote_field_flag
          (id, quote_id, field_key, note, flagged_by, flagged_at, cleared_by, cleared_at)
          values (${uuidv7()}, ${q!.id}, 'market', ${note}, ${q!.kam}, now(), ${clearedBy}, ${clearedAt})`);
    await rolledBack(async (tx) => {
      await insert(tx, 'x'.repeat(500), null, null);
      await insert(tx, 'Cleared by the system', null, new Date().toISOString());
    });
    for (const [note, by, at] of [
      ['', null, null],
      ['x'.repeat(501), null, null],
      ['A clearer with no date', q!.kam, null],
    ] as const) {
      await rolledBack(async (tx) => {
        expect(await pgError(insert(tx, note, by, at))).toBe('23514');
      });
    }
  });

  describe('row-level security', () => {
    let own: string;
    let other: string;
    beforeAll(async () => {
      const kam = persona('kam-owner');
      const rows = await raw<{ id: string; kam_user_id: string }>(
        db as never,
        sql`select id, kam_user_id from quote order by quote_number`,
      );
      own = rows.find((r) => r.kam_user_id === kam.id)!.id;
      other = rows.find((r) => r.kam_user_id !== kam.id)!.id;
    });

    it('is enabled and forced, with the app, migrator and read-only policies', async () => {
      const [cls] = await raw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        db as never,
        sql`select relrowsecurity, relforcerowsecurity from pg_class where relname = 'quote_field_flag'`,
      );
      expect(cls).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      const policies = await raw<{ policyname: string }>(
        db as never,
        sql`select policyname from pg_policies where tablename = 'quote_field_flag' order by policyname`,
      );
      expect(policies.map((p) => p.policyname)).toEqual([
        'quote_field_flag_app',
        'quote_field_flag_migrator',
        'quote_field_flag_readonly',
      ]);
      const [grants] = await raw<{ del: boolean; trunc: boolean; upd: boolean }>(
        db as never,
        sql`select has_table_privilege('ccq_app', 'quote_field_flag', 'DELETE') as del,
                   has_table_privilege('ccq_app', 'quote_field_flag', 'TRUNCATE') as trunc,
                   has_table_privilege('ccq_app', 'quote_field_flag', 'UPDATE') as upd`,
      );
      expect(grants).toEqual({ del: false, trunc: false, upd: true });
    });

    it('an owner-scoped KAM sees only flags on quotes they can see', async () => {
      const flagger = persona('kam-owner').id;
      const ids = [uuidv7(), uuidv7()];
      await db.execute(sql`
        insert into quote_field_flag (id, quote_id, field_key, note, flagged_by, flagged_at) values
          (${ids[0]}, ${own}, 'market', 'Check the market', ${flagger}, now()),
          (${ids[1]}, ${other}, 'market', 'Check the market', ${flagger}, now())`);
      try {
        await asPersona(db, 'kam-owner', async (tx) => {
          const seen = await raw<{ id: string }>(
            tx,
            sql`select id from quote_field_flag where id in (${ids[0]}, ${ids[1]})`,
          );
          expect(seen.map((r) => r.id)).toEqual([ids[0]]);
        });
      } finally {
        // The owner (superuser) may remove test rows; the app may not.
        await db.execute(sql`delete from quote_field_flag where id in (${ids[0]}, ${ids[1]})`);
      }
    });
  });

  it('the seed holds the switch off, the limit 200 and the matrix rows (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      const rows = await settings(tx);
      expect(rows.map((r) => r.key)).toEqual([...KEYS].sort());
      for (const r of rows) expect(r).toMatchObject({ provisional: true, ...SETTINGS[r.key] });
      const perms = await permissionRows(tx);
      expect(perms.map((r) => r.role)).toEqual(
        Object.keys(PERMISSION_MATRIX['quote.flagField']).sort(),
      );
      for (const r of perms) expect(r).toMatchObject({ qualifier: null, provisional: true });
    });
  });

  it('adds the settings and rows to an existing environment, as the seed has them; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = { settings: await settings(tx), perms: await permissionRows(tx) };
      await preFb38(tx);
      expect(await settings(tx)).toEqual([]);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded.settings);
      expect(await permissionRows(tx)).toEqual(seeded.perms);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded.settings);
      expect(await permissionRows(tx)).toEqual(seeded.perms);
    });
  });

  it('leaves an Admin-edited row alone', async () => {
    await rolledBack(async (tx) => {
      await preFb38(tx);
      await runMigration(tx);
      await tx.execute(
        sql`update app_setting set value = 'true'::jsonb, description = 'edited by an Admin', version = version + 1
            where key = 'field_flags_enabled'`,
      );
      await tx.execute(
        sql`update app_setting set value = '120'::jsonb, provisional = false, approved_at = now()
            where key = 'field_flag_note_max_length'`,
      );
      await runMigration(tx);
      const rows = await settings(tx);
      expect(rows.find((r) => r.key === 'field_flags_enabled')).toMatchObject({
        value: true,
        description: 'edited by an Admin',
      });
      expect(rows.find((r) => r.key === 'field_flag_note_max_length')).toMatchObject({
        value: 120,
        provisional: false,
      });
    });
  });

  it('a database with no config yet is untouched (the seed inserts the same rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await tx.execute(sql`delete from role_permission`);
      await runMigration(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
      expect(await raw(tx, sql`select 1 from role_permission`)).toEqual([]);
    });
  });

  it('the regenerated CHECK lists accept quote.flagField and still refuse an unknown one', async () => {
    await rolledBack(async (tx) => {
      await preFb38(tx);
      await runMigration(tx);
      expect(await permissionRows(tx)).toHaveLength(5);
      expect(
        await pgError(
          tx.execute(
            sql`insert into role_permission (id, role, permission, provisional)
                values (gen_random_uuid(), 'Admin', 'quote.flagUnknown', true)`,
          ),
        ),
      ).toBe('23514');
    });
  });
});
