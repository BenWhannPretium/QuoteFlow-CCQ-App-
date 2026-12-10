import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { pgError, raw, testDb } from './helpers';
import {
  INTAKE_CHANNEL_CONFLICT_CHECK_DESCRIPTION,
  INTAKE_CHANNEL_CONFLICT_CHECK_ENABLED,
  INTAKE_END_USER_DISTRIBUTOR_DESCRIPTION,
  INTAKE_END_USER_DISTRIBUTOR_MAX_LENGTH,
  INTAKE_FIELD_HELP,
} from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-34 (N1201-01, N1201-02, N1201-04) in existing environments.
 *
 * - "Competitor lost to" is backfilled onto quotes already closed Lost from the closing decision (found
 *   as outcome-view.ts finds it), trimmed and capped; a blank is skipped; a re-run changes nothing.
 * - The two settings (provisional; the channel check OFF) and the two help entries are added; an approved
 *   or Admin-edited row is left alone; a database with no config is untouched.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statements in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb34_outcome_and_intake_fields.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- FB-34: data.'));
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

const SETTINGS = {
  intake_end_user_distributor_max_length: {
    value: INTAKE_END_USER_DISTRIBUTOR_MAX_LENGTH,
    description: INTAKE_END_USER_DISTRIBUTOR_DESCRIPTION,
  },
  intake_channel_conflict_check_enabled: {
    value: INTAKE_CHANNEL_CONFLICT_CHECK_ENABLED,
    description: INTAKE_CHANNEL_CONFLICT_CHECK_DESCRIPTION,
  },
} as const;
const HELP_KEYS = ['end_user_name', 'distributor_or_filler_name'] as const;
/** What 0060 writes. FB-49 (migration 0076) later rewords end_user_name ("Required when … a distributor"). */
const FB34_HELP: Record<(typeof HELP_KEYS)[number], string> = {
  end_user_name:
    'The brand or company the product is for, when that is not the customer (for example a retail brand). Optional.',
  distributor_or_filler_name: INTAKE_FIELD_HELP.distributor_or_filler_name!,
};

const setting = async (tx: Tx, key: string) =>
  (
    await raw<{ value: unknown; description: string; provisional: boolean }>(
      tx,
      sql`select value, description, provisional from app_setting where key = ${key}`,
    )
  )[0];
const helpVersion = async (tx: Tx) =>
  (
    await raw<{ version: number }>(
      tx,
      sql`select version from app_setting where key = 'intake_field_help'`,
    )
  )[0]!.version;
const help = async (tx: Tx) =>
  (
    await raw<{ value: Record<string, string> }>(
      tx,
      sql`select value from app_setting where key = 'intake_field_help'`,
    )
  )[0]!.value;

/** Before FB-34: no new settings and no new help entries. */
async function preFb34(tx: Tx) {
  await tx.execute(
    sql`delete from app_setting where key in ('intake_end_user_distributor_max_length', 'intake_channel_conflict_check_enabled')`,
  );
  await tx.execute(
    sql`update app_setting set value = value - 'end_user_name' - 'distributor_or_filler_name' where key = 'intake_field_help'`,
  );
}

/** A synthetic quote closed Lost (stage CLOSED_LOST), its competitor column empty. */
async function closedLostQuote(tx: Tx): Promise<{ id: string; kam: string; version: number }> {
  const [q] = await raw<{ id: string; kam_user_id: string; version: number }>(
    tx,
    sql`select id, kam_user_id, version from quote order by quote_number limit 1`,
  );
  await tx.execute(sql`
    update quote set status = 'closed', stage_key = 'CLOSED_LOST', outcome = 'lost',
      outcome_reason_code = 'PRICE', closure_owner_id = kam_user_id, closed_at = now(),
      outcome_competitor = null
    where id = ${q!.id}`);
  return { id: q!.id, kam: q!.kam_user_id, version: q!.version };
}

async function decision(
  tx: Tx,
  q: { id: string; kam: string; version: number },
  at: string,
  target: string | null,
  payload: Record<string, unknown> | null,
) {
  await tx.execute(sql`
    insert into gate_decision (id, quote_id, gate_key, outcome_key, decided_by, decided_at,
      target_stage_key, quote_version, payload, created_by)
    values (gen_random_uuid(), ${q.id}, 'G5', 'lost', ${q.kam}, ${at}::timestamptz, ${target},
      ${q.version}, ${payload === null ? null : JSON.stringify(payload)}::jsonb, ${q.kam})`);
}

const competitorOf = async (tx: Tx, id: string) =>
  (
    await raw<{ outcome_competitor: string | null }>(
      tx,
      sql`select outcome_competitor from quote where id = ${id}`,
    )
  )[0]!.outcome_competitor;

describe('0060 FB-34', () => {
  it('has a backfill, a settings insert and one help statement to run', () => {
    expect(statements).toHaveLength(3);
  });

  it('adds the columns, and caps the competitor at 200 characters in the database', async () => {
    await rolledBack(async (tx) => {
      const cols = await raw<{ table_name: string; column_name: string; data_type: string }>(
        tx,
        sql`select table_name, column_name, data_type from information_schema.columns
            where (table_name, column_name) in (('quote', 'end_user_name'),
              ('quote', 'distributor_or_filler_name'), ('quote', 'outcome_competitor'),
              ('quote_item', 'no_channel_conflict_confirmed'))
            order by table_name, column_name`,
      );
      expect(cols.map((c) => `${c.table_name}.${c.column_name}:${c.data_type}`)).toEqual([
        'quote.distributor_or_filler_name:text',
        'quote.end_user_name:text',
        'quote.outcome_competitor:text',
        'quote_item.no_channel_conflict_confirmed:boolean',
      ]);
      const q = await closedLostQuote(tx);
      await tx.execute(sql`savepoint s`);
      expect(
        await pgError(
          tx.execute(
            sql`update quote set outcome_competitor = ${'x'.repeat(201)} where id = ${q.id}`,
          ),
        ),
      ).toBe('23514');
      await tx.execute(sql`rollback to savepoint s`);
      // No database cap on the end user / distributor: the setting is the only limit.
      await tx.execute(
        sql`update quote set end_user_name = ${'x'.repeat(5000)}, distributor_or_filler_name = ${'y'.repeat(5000)} where id = ${q.id}`,
      );
    });
  });

  describe('backfills "Competitor lost to" from the closing decision', () => {
    it('takes the newest decision into the quote stage, trimmed and capped; a re-run changes nothing', async () => {
      await rolledBack(async (tx) => {
        const q = await closedLostQuote(tx);
        await decision(tx, q, '2026-11-01T10:00:00Z', 'CLOSED_LOST', { competitor: 'Older Rival' });
        await decision(tx, q, '2026-11-02T10:00:00Z', 'CLOSED_LOST', {
          competitor: `  ${'R'.repeat(250)}  `,
        });
        // A later decision that did not move the quote into its stage is not the closing one.
        await decision(tx, q, '2026-11-03T10:00:00Z', null, { competitor: 'Not the closer' });
        await runMigration(tx);
        expect(await competitorOf(tx, q.id)).toBe('R'.repeat(200));
        await runMigration(tx);
        expect(await competitorOf(tx, q.id)).toBe('R'.repeat(200));
        // The decision's payload is untouched.
        const [p] = await raw<{ c: string }>(
          tx,
          sql`select payload ->> 'competitor' as c from gate_decision
              where quote_id = ${q.id} and decided_at = '2026-11-02T10:00:00Z'`,
        );
        expect(p!.c).toBe(`  ${'R'.repeat(250)}  `);
      });
    });

    it('skips a blank or missing competitor, and keeps a value already set', async () => {
      await rolledBack(async (tx) => {
        const q = await closedLostQuote(tx);
        await decision(tx, q, '2026-11-02T10:00:00Z', 'CLOSED_LOST', { competitor: '   ' });
        await runMigration(tx);
        expect(await competitorOf(tx, q.id)).toBeNull();
        await decision(tx, q, '2026-11-03T10:00:00Z', 'CLOSED_LOST', null);
        await runMigration(tx);
        expect(await competitorOf(tx, q.id)).toBeNull();
        await decision(tx, q, '2026-11-04T10:00:00Z', 'CLOSED_LOST', {
          competitor: 'Synthetic Rival',
        });
        await tx.execute(
          sql`update quote set outcome_competitor = 'Already set' where id = ${q.id}`,
        );
        await runMigration(tx);
        expect(await competitorOf(tx, q.id)).toBe('Already set');
      });
    });

    it('leaves any other closure alone', async () => {
      await rolledBack(async (tx) => {
        const q = await closedLostQuote(tx);
        await tx.execute(
          sql`update quote set stage_key = 'EXPIRED', outcome = 'expired' where id = ${q.id}`,
        );
        await decision(tx, q, '2026-11-02T10:00:00Z', 'EXPIRED', { competitor: 'Synthetic Rival' });
        await runMigration(tx);
        expect(await competitorOf(tx, q.id)).toBeNull();
      });
    });
  });

  it('adds the settings, provisional and as the seed has them (the channel check off), and the help', async () => {
    await rolledBack(async (tx) => {
      await preFb34(tx);
      const version = await helpVersion(tx);
      await runMigration(tx);
      // Both entries are added by one statement: the help row's version goes up exactly once.
      expect(await helpVersion(tx)).toBe(version + 1);
      for (const [key, want] of Object.entries(SETTINGS)) {
        expect(await setting(tx, key)).toMatchObject({ ...want, provisional: true });
      }
      expect(INTAKE_CHANNEL_CONFLICT_CHECK_ENABLED).toBe(false);
      const h = await help(tx);
      for (const k of HELP_KEYS) expect(h[k]).toBe(FB34_HELP[k]);
      // Running it again changes nothing.
      const before = await raw(tx, sql`select key, value, version from app_setting order by key`);
      await runMigration(tx);
      expect(await raw(tx, sql`select key, value, version from app_setting order by key`)).toEqual(
        before,
      );
    });
  });

  it('adds only the missing entry, never overwrites a present one, and bumps the version once', async () => {
    await rolledBack(async (tx) => {
      await preFb34(tx);
      await tx.execute(
        sql`update app_setting set value = jsonb_set(value, '{end_user_name}', '"An Admin''s words"') where key = 'intake_field_help'`,
      );
      const version = await helpVersion(tx);
      await runMigration(tx);
      const h = await help(tx);
      expect(h.end_user_name).toBe("An Admin's words");
      expect(h.distributor_or_filler_name).toBe(INTAKE_FIELD_HELP.distributor_or_filler_name);
      expect(await helpVersion(tx)).toBe(version + 1);
      // Both present now: a re-run does not touch the row.
      await runMigration(tx);
      expect(await helpVersion(tx)).toBe(version + 1);
      expect(await help(tx)).toEqual(h);
    });
  });

  it('leaves an Admin-edited or approved setting and help alone', async () => {
    await rolledBack(async (tx) => {
      await preFb34(tx);
      await runMigration(tx);
      await tx.execute(
        sql`update app_setting set value = 'true'::jsonb, description = 'edited by an Admin' where key = 'intake_channel_conflict_check_enabled'`,
      );
      await tx.execute(
        sql`update app_setting set value = jsonb_set(value, '{end_user_name}', '"An Admin''s words"') where key = 'intake_field_help'`,
      );
      await runMigration(tx);
      expect(await setting(tx, 'intake_channel_conflict_check_enabled')).toMatchObject({
        value: true,
        description: 'edited by an Admin',
      });
      expect((await help(tx)).end_user_name).toBe("An Admin's words");

      // An approved help row is not given the new entries.
      await preFb34(tx);
      await tx.execute(
        sql`update app_setting set provisional = false, approved_at = now() where key = 'intake_field_help'`,
      );
      await runMigration(tx);
      const h = await help(tx);
      for (const k of HELP_KEYS) expect(h).not.toHaveProperty(k);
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
