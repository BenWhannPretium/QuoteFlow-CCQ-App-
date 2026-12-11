import { readdirSync, readFileSync } from 'node:fs';

import { SEED_REASON_CODES } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { FB56_SETTINGS, FB62_SETTINGS } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * Bundle E (FB-56, FB-61, FB-62; FB-57 cut, FB-61 has no schema) in existing environments: one
 * migration.
 *
 * FB-56: five nullable columns on quote (the offer-sent record and the "Not yet" snooze), every one null on
 * an existing row; four settings (email_default_modes empty, offer_sent_prompt_enabled off, the two
 * placeholders), provisional and word for word as the seed. Inserted only where absent; an Admin-edited row
 * is left alone; a re-run changes nothing; a database with no config yet is untouched.
 *
 * FB-62: quote.requote_mode and quote_draft.requote_mode (nullable, checked), copied_from_quote_id on
 * eng_review, eng_cost_line and capacity_evidence (nullable, nothing backfilled); the setting
 * requote_unchanged_enabled (on) and requote_unchanged_skip_g1 (off), both provisional, and the "Expired" send-back reason (rework), inserted only
 * where absent.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs a data
 * statement in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb56_62_notices_capacity_requote.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const dataStatements = (marker: string) => {
  const start = MIGRATION.indexOf(marker);
  if (start < 0) return [];
  const rest = MIGRATION.slice(start);
  const next = rest.indexOf('-- FB-', marker.length);
  const block = next < 0 ? rest : rest.slice(0, next);
  return block.split('--> statement-breakpoint').filter((s) => {
    const body = s.replace(/--.*$/gm, '').trim();
    return body !== '' && /^(INSERT|UPDATE|DELETE)/i.test(body);
  });
};
const FB56_DATA = dataStatements('-- FB-56: data.');
const FB62_DATA = dataStatements('-- FB-62: data.');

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
const run = async (tx: Tx, statements: string[]) => {
  for (const s of statements) await tx.execute(sql.raw(s));
};

const settingsFor = (keys: readonly string[]) => async (tx: Tx) =>
  raw<{ key: string; value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select key, value, description, provisional, version from app_setting
        where key in (${sql.join(
          keys.map((k) => sql`${k}`),
          sql`, `,
        )})
        order by key`,
  );

describe('bundle E migration: FB-56 (which notices email; have you sent the offer?)', () => {
  const KEYS = FB56_SETTINGS.map((s) => s.key);
  const settings = settingsFor(KEYS);

  it('has one settings insert, and the new quote columns are nullable with nothing backfilled', async () => {
    expect(FB56_DATA).toHaveLength(1);
    expect(KEYS).toEqual([
      'email_default_modes',
      'offer_sent_prompt_enabled',
      'offer_sent_prompt_after_days',
      'offer_sent_prompt_max',
    ]);
    const cols = [
      ...(await db.execute<{ column_name: string; is_nullable: string; data_type: string }>(
        sql`select column_name, is_nullable, data_type from information_schema.columns
          where table_name = 'quote' and column_name in
            ('offer_sent_at','offer_sent_note','offer_sent_by','offer_sent_recorded_at','offer_prompt_snoozed_until')
          order by column_name`,
      )),
    ];
    expect(cols).toEqual([
      {
        column_name: 'offer_prompt_snoozed_until',
        is_nullable: 'YES',
        data_type: 'timestamp with time zone',
      },
      { column_name: 'offer_sent_at', is_nullable: 'YES', data_type: 'timestamp with time zone' },
      { column_name: 'offer_sent_by', is_nullable: 'YES', data_type: 'uuid' },
      { column_name: 'offer_sent_note', is_nullable: 'YES', data_type: 'text' },
      {
        column_name: 'offer_sent_recorded_at',
        is_nullable: 'YES',
        data_type: 'timestamp with time zone',
      },
    ]);
    const code = MIGRATION.replace(/--.*$/gm, '');
    expect(code).not.toMatch(/UPDATE\s+"quote"/i);
  });

  it('refuses an offer-sent note over 300 characters', async () => {
    await rolledBack(async (tx) => {
      const [q] = await raw<{ id: string }>(tx, sql`select id from quote limit 1`);
      if (!q) return;
      await expect(
        tx.execute(sql`update quote set offer_sent_note = ${'x'.repeat(301)} where id = ${q.id}`),
      ).rejects.toThrow();
    });
  });

  it('the seed holds the four settings, the switch off and the map empty, all provisional', async () => {
    await rolledBack(async (tx) => {
      const rows = await settings(tx);
      expect(rows).toEqual(
        [...FB56_SETTINGS]
          .sort((a, b) => a.key.localeCompare(b.key))
          .map((s) => ({
            key: s.key,
            value: s.value,
            description: s.description,
            provisional: true,
            version: 1,
          })),
      );
      expect(rows.find((r) => r.key === 'offer_sent_prompt_enabled')?.value).toBe(false);
      expect(rows.find((r) => r.key === 'email_default_modes')?.value).toEqual({});
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = await settings(tx);
      await tx.execute(
        sql`delete from app_setting where key in (${sql.join(
          KEYS.map((k) => sql`${k}`),
          sql`, `,
        )})`,
      );
      expect(await settings(tx)).toEqual([]);
      await run(tx, FB56_DATA);
      expect(await settings(tx)).toEqual(seeded);
      await run(tx, FB56_DATA);
      expect(await settings(tx)).toEqual(seeded);
    });
  });

  it('leaves an Admin-edited row alone and inserts only the missing ones', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '{"comment.mention":"none"}'::jsonb, provisional = false,
              version = version + 1
            where key = 'email_default_modes'`,
      );
      await tx.execute(sql`delete from app_setting where key = 'offer_sent_prompt_max'`);
      await run(tx, FB56_DATA);
      const rows = await settings(tx);
      expect(rows.find((r) => r.key === 'email_default_modes')).toMatchObject({
        value: { 'comment.mention': 'none' },
        provisional: false,
        version: 2,
      });
      expect(rows.find((r) => r.key === 'offer_sent_prompt_max')).toMatchObject({
        value: 2,
        provisional: true,
        version: 1,
      });
    });
  });

  it('a database with no config yet is untouched (the seed inserts the same rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await run(tx, FB56_DATA);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
    });
  });
});

describe('bundle E migration: FB-62 (the "nothing has changed" re-quote)', () => {
  const settings = settingsFor(FB62_SETTINGS.map((s) => s.key));
  const expiredReason = (tx: Tx) =>
    raw<{ label: string; sort: number; active: boolean; provisional: boolean; version: number }>(
      tx,
      sql`select label, sort, active, provisional, version from reason_code
          where context = 'rework' and code = 'expired'`,
    );
  const seedReason = SEED_REASON_CODES.findIndex(
    (r) => r.context === 'rework' && r.code === 'expired',
  );

  it('has two data inserts; the new columns are nullable and nothing is backfilled', async () => {
    expect(FB62_DATA).toHaveLength(2);
    const cols = [
      ...(await db.execute<{ table_name: string; column_name: string; is_nullable: string }>(
        sql`select table_name, column_name, is_nullable from information_schema.columns
          where (table_name in ('quote', 'quote_draft') and column_name = 'requote_mode')
             or (table_name in ('eng_review', 'eng_cost_line', 'capacity_evidence')
                 and column_name = 'copied_from_quote_id')
          order by table_name`,
      )),
    ];
    expect(cols.map((c) => [c.table_name, c.column_name, c.is_nullable])).toEqual([
      ['capacity_evidence', 'copied_from_quote_id', 'YES'],
      ['eng_cost_line', 'copied_from_quote_id', 'YES'],
      ['eng_review', 'copied_from_quote_id', 'YES'],
      ['quote', 'requote_mode', 'YES'],
      ['quote_draft', 'requote_mode', 'YES'],
    ]);
    const code = MIGRATION.replace(/--.*$/gm, '');
    expect(code).not.toMatch(
      /UPDATE\s+"(eng_review|eng_cost_line|capacity_evidence|quote_draft)"/i,
    );
  });

  it('refuses a mode other than full or unchanged', async () => {
    await rolledBack(async (tx) => {
      const [q] = await raw<{ id: string }>(tx, sql`select id from quote limit 1`);
      if (!q) return;
      await expect(
        tx.execute(sql`update quote set requote_mode = 'quick' where id = ${q.id}`),
      ).rejects.toThrow();
    });
  });

  it('the seed holds the two settings (the choice on, the G1 skip off) and the reason (provisional, sorted as the seed)', async () => {
    await rolledBack(async (tx) => {
      expect(await settings(tx)).toEqual(
        FB62_SETTINGS.map((s) => ({
          key: s.key,
          value: s.value,
          description: s.description,
          provisional: true,
          version: 1,
        })),
      );
      expect((await settings(tx)).map((r) => [r.key, r.value])).toEqual([
        ['requote_unchanged_enabled', true],
        ['requote_unchanged_skip_g1', false],
      ]);
      expect(await expiredReason(tx)).toEqual([
        {
          label: 'Expired',
          sort: (seedReason + 1) * 10,
          active: true,
          provisional: true,
          version: 1,
        },
      ]);
      expect(MIGRATION).toContain(`'Expired', true, false, ${(seedReason + 1) * 10}, true`);
    });
  });

  it('brings an existing environment to the seed; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      const seeded = await settings(tx);
      const reason = await expiredReason(tx);
      await tx.execute(
        sql`delete from app_setting where key in ('requote_unchanged_enabled', 'requote_unchanged_skip_g1')`,
      );
      await tx.execute(sql`delete from reason_code where context = 'rework' and code = 'expired'`);
      await run(tx, FB62_DATA);
      expect(await settings(tx)).toEqual(seeded);
      expect(await expiredReason(tx)).toEqual(reason);
      await run(tx, FB62_DATA);
      expect(await settings(tx)).toEqual(seeded);
      expect(await expiredReason(tx)).toEqual(reason);
    });
  });

  it('leaves Admin-edited rows alone', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = 'false'::jsonb, provisional = false, version = version + 1
            where key = 'requote_unchanged_enabled'`,
      );
      await tx.execute(
        sql`update reason_code set label = 'Offer expired', version = version + 1
            where context = 'rework' and code = 'expired'`,
      );
      await run(tx, FB62_DATA);
      expect((await settings(tx))[0]).toMatchObject({
        value: false,
        provisional: false,
        version: 2,
      });
      expect((await expiredReason(tx))[0]).toMatchObject({ label: 'Offer expired', version: 2 });
    });
  });

  it('a database with no config yet is untouched', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      await tx.execute(sql`delete from reason_code`);
      await run(tx, FB62_DATA);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
      expect(await raw(tx, sql`select 1 from reason_code`)).toEqual([]);
    });
  });
});
