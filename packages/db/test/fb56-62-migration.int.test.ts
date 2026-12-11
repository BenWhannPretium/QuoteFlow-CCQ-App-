import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { FB56_SETTINGS } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * Bundle E (FB-56, FB-57, FB-61, FB-62) in existing environments: one migration.
 *
 * FB-56: five nullable columns on quote (the offer-sent record and the "Not yet" snooze), every one null on
 * an existing row; four settings (email_default_modes empty, offer_sent_prompt_enabled off, the two
 * placeholders), provisional and word for word as the seed. Inserted only where absent; an Admin-edited row
 * is left alone; a re-run changes nothing; a database with no config yet is untouched.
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
