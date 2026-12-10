import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import { FB47_SETTINGS } from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * FB-47 (N1208-07, provisional, switched off) in existing environments.
 *
 * - No schema change: five settings (the switch, off; the placeholder days by stage; the repeat
 *   interval; the maximum; the hour), provisional and word for word as the seed.
 * - Inserted only where absent; an Admin-edited row is left alone; a re-run changes nothing; a database
 *   with no config yet is untouched (the seed inserts the same rows). No quote or notification is touched.
 *
 * The migration ran in the global setup (an empty database, then the seed); each test re-runs its data
 * statement in a rolled-back transaction from the state an environment had before it.
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb47_stalled_reminders.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const DATA = MIGRATION.slice(MIGRATION.indexOf('-- FB-47: data.'));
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

const KEYS = FB47_SETTINGS.map((s) => s.key);
const settings = async (tx: Tx) =>
  raw<{ key: string; value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select key, value, description, provisional, version from app_setting
        where key in (${sql.join(
          KEYS.map((k) => sql`${k}`),
          sql`, `,
        )})
        order by key`,
  );

describe('FB-47 migration (reminders for stalled items)', () => {
  it('has one settings insert to run, and touches no quote or notification', () => {
    expect(statements).toHaveLength(1);
    const code = MIGRATION.replace(/--.*$/gm, '');
    expect(code).not.toMatch(/"quote"|\bnotification\b|stage_history/i);
    expect(KEYS).toEqual([
      'stalled_reminders_enabled',
      'stalled_reminder_after_days',
      'stalled_reminder_repeat_days',
      'stalled_reminder_max',
      'stalled_reminder_hour_central',
    ]);
  });

  it('the seed holds the five settings, the switch off, all provisional (a fresh database)', async () => {
    await rolledBack(async (tx) => {
      const rows = await settings(tx);
      expect(rows).toEqual(
        [...FB47_SETTINGS]
          .sort((a, b) => a.key.localeCompare(b.key))
          .map((s) => ({
            key: s.key,
            value: s.value,
            description: s.description,
            provisional: true,
            version: 1,
          })),
      );
      expect(rows.find((r) => r.key === 'stalled_reminders_enabled')?.value).toBe(false);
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
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
      await runMigration(tx);
      expect(await settings(tx)).toEqual(seeded);
    });
  });

  it('leaves an Admin-edited row alone and inserts only the missing ones', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = 'true'::jsonb, provisional = false, version = version + 1
            where key = 'stalled_reminders_enabled'`,
      );
      await tx.execute(sql`delete from app_setting where key = 'stalled_reminder_max'`);
      await runMigration(tx);
      const rows = await settings(tx);
      expect(rows.find((r) => r.key === 'stalled_reminders_enabled')).toMatchObject({
        value: true,
        provisional: false,
        version: 2,
      });
      expect(rows.find((r) => r.key === 'stalled_reminder_max')).toMatchObject({
        value: 3,
        provisional: true,
        version: 1,
      });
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
