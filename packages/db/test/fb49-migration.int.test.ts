import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import {
  INTAKE_DISTRIBUTOR_ACCOUNT_IDS_DESCRIPTION,
  INTAKE_FIELD_HELP,
} from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-49 (N1209-05, provisional) in existing environments.
 *
 * - quote.customer_is_distributor (NOT NULL, false): every existing quote reads false, so no quote past
 *   intake is ever blocked by the rule.
 * - The setting intake_distributor_account_ids, empty and provisional, inserted only where absent.
 * - The help: end_user_name says when it is required (only while it holds the FB-34 words), and the box's
 *   help is added where absent. An approved or Admin-edited row is left alone.
 * - A re-run changes nothing; a database with no config is untouched.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb48_51_intake_pricing.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const START = MIGRATION.indexOf('-- FB-49: data.');
const END = MIGRATION.indexOf('-- ── FB-5');
const DATA = MIGRATION.slice(START, END === -1 ? undefined : END);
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

const FB34_END_USER_HELP =
  'The brand or company the product is for, when that is not the customer (for example a retail brand). Optional.';
const KEY = 'intake_distributor_account_ids';

/** The setting and help as they stood before FB-49 (FB-34's words, no box help, no list). */
async function preFb49(tx: Tx) {
  await tx.execute(sql`
    update app_setting
      set value = jsonb_set(value - 'customer_is_distributor', '{end_user_name}', to_jsonb(${FB34_END_USER_HELP}::text))
      where key = 'intake_field_help'`);
  await tx.execute(sql`delete from app_setting where key = ${KEY}`);
}

const help = async (tx: Tx) =>
  (
    await raw<{ value: Record<string, string>; version: number }>(
      tx,
      sql`select value, version from app_setting where key = 'intake_field_help'`,
    )
  )[0]!;
const setting = async (tx: Tx) =>
  (
    await raw<{ value: unknown; description: string; provisional: boolean }>(
      tx,
      sql`select value, description, provisional from app_setting where key = ${KEY}`,
    )
  )[0];

describe('FB-49 migration (existing environments)', () => {
  it('has one setting and two help statements to run', () => {
    expect(START).toBeGreaterThan(-1);
    expect(statements).toHaveLength(3);
  });

  it('adds quote.customer_is_distributor, NOT NULL default false', async () => {
    await rolledBack(async (tx) => {
      expect(
        await raw(
          tx,
          sql`select data_type, is_nullable, column_default from information_schema.columns
              where table_name = 'quote' and column_name = 'customer_is_distributor'`,
        ),
      ).toEqual([{ data_type: 'boolean', is_nullable: 'NO', column_default: 'false' }]);
      // Not on quote_item: it is a request-level field.
      expect(
        await raw(
          tx,
          sql`select 1 from information_schema.columns
              where table_name = 'quote_item' and column_name = 'customer_is_distributor'`,
        ),
      ).toEqual([]);
    });
  });

  it('the seed holds the setting (empty, provisional) and the help (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      expect(await setting(tx)).toEqual({
        value: [],
        description: INTAKE_DISTRIBUTOR_ACCOUNT_IDS_DESCRIPTION,
        provisional: true,
      });
      const h = await help(tx);
      expect(h.value.end_user_name).toBe(INTAKE_FIELD_HELP.end_user_name);
      expect(h.value.customer_is_distributor).toBe(INTAKE_FIELD_HELP.customer_is_distributor);
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      await preFb49(tx);
      const version = (await help(tx)).version;
      await runMigration(tx);
      expect(await setting(tx)).toEqual({
        value: [],
        description: INTAKE_DISTRIBUTOR_ACCOUNT_IDS_DESCRIPTION,
        provisional: true,
      });
      const h = await help(tx);
      expect(h.value.end_user_name).toBe(INTAKE_FIELD_HELP.end_user_name);
      expect(h.value.customer_is_distributor).toBe(INTAKE_FIELD_HELP.customer_is_distributor);
      expect(h.version).toBe(version + 2);
      const before = await raw(tx, sql`select key, value, version from app_setting order by key`);
      await runMigration(tx);
      expect(await raw(tx, sql`select key, value, version from app_setting order by key`)).toEqual(
        before,
      );
    });
  });

  it('leaves an Admin-set list, Admin help words and an approved help row alone', async () => {
    await rolledBack(async (tx) => {
      await preFb49(tx);
      await tx.execute(sql`
        insert into app_setting (id, key, value, description, provisional)
        values (gen_random_uuid(), ${KEY}, '["001SYN00000DIST042"]'::jsonb, 'Admin', false)`);
      await tx.execute(sql`
        update app_setting set value = jsonb_set(value, '{end_user_name}', '"An Admin''s words"')
          where key = 'intake_field_help'`);
      await runMigration(tx);
      expect(await setting(tx)).toMatchObject({
        value: ['001SYN00000DIST042'],
        provisional: false,
      });
      const h = await help(tx);
      expect(h.value.end_user_name).toBe("An Admin's words");
      // The box's help is new: added beside the Admin's words.
      expect(h.value.customer_is_distributor).toBe(INTAKE_FIELD_HELP.customer_is_distributor);

      // An approved help row is never touched.
      await preFb49(tx);
      await tx.execute(
        sql`update app_setting set approved_at = now() where key = 'intake_field_help'`,
      );
      const approved = await help(tx);
      await runMigration(tx);
      expect(await help(tx)).toEqual(approved);
    });
  });

  it('existing quotes read false', async () => {
    await rolledBack(async (tx) => {
      const rows = await raw<{ n: number }>(
        tx,
        sql`select count(*)::int as n from quote where customer_is_distributor`,
      );
      expect(rows[0]!.n).toBe(0);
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
