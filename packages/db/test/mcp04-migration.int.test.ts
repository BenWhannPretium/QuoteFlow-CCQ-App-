import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asPersona, persona, pgError, raw, testDb } from './helpers';
import { VALUE_LISTS } from '../seeds/config/value-lists';
import type { Tx } from '../src/client';
import { uuidv7 } from '../src/ids';
import { MIGRATIONS_DIR, dropAll, ensureDatabase, runMigrations } from '../src/migrate';

/**
 * MCP-04 (plan P0-4): `intake_field_source`, where each assistant-filled intake answer came from.
 *
 * - Upgrade: a database migrated with the build before MCP-04 and holding drafts and value lists is
 *   upgraded as a deploy does it. The table appears empty, the drafts are untouched, the five source kinds
 *   are added (provisional, as the seed has them), and a re-run changes nothing; an Admin's edit of a kind
 *   is kept. A database with no value lists yet gets none (the seed inserts them).
 * - The table: Fabric-safe columns only; the note, reason, cleared and owner checks.
 * - Row-level security (on the seeded test database): a draft's rows as the draft (its KAM, Admin), a
 *   submitted one's as the quote, a discarded one's to Admin only; the app may not delete or truncate.
 */
interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

const TAG_SUFFIX = '_mcp_field_provenance';
const journal = JSON.parse(readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, 'utf8')) as Journal;
const FILE = readdirSync(MIGRATIONS_DIR).find((f) => f.endsWith(`${TAG_SUFFIX}.sql`))!;
const MIGRATION = readFileSync(join(MIGRATIONS_DIR, FILE), 'utf8');
const MCP04_AT = journal.entries.findIndex((e) => e.tag.endsWith(TAG_SUFFIX));

const KINDS = VALUE_LISTS.intake_source_kind.map(([code, label], i) => ({
  code,
  label,
  sort: (i + 1) * 10,
}));

describe('migration MCP-04 on a database with drafts (the upgrade path)', () => {
  const url = (() => {
    const u = new URL(process.env.DB_TEST_URL!);
    u.pathname = `${u.pathname}_mcp04`;
    return u.toString();
  })();
  let pg: postgres.Sql;
  let dir: string;
  const DRAFT = '01890000-0000-7000-8000-0000000000d1';
  const kinds = () =>
    pg<{ code: string; label: string; sort: number; provisional: boolean; active: boolean }[]>`
      select code, label, sort, provisional, active from value_list
      where list_key = 'intake_source_kind' order by sort`;
  const table = async () =>
    (
      await pg<
        { n: number }[]
      >`select count(*)::int as n from pg_class where relname = 'intake_field_source'`
    )[0]!.n;

  beforeAll(async () => {
    expect(MCP04_AT, 'MCP-04 is in the journal').toBeGreaterThan(0);
    await ensureDatabase(url);
    await dropAll(url);
    // The build before MCP-04: every migration before it.
    dir = mkdtempSync(join(tmpdir(), 'ccq-mcp04-'));
    cpSync(MIGRATIONS_DIR, dir, { recursive: true });
    writeFileSync(
      `${dir}/meta/_journal.json`,
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, MCP04_AT) }),
    );
    const pre = postgres(url, { max: 1, onnotice: () => {} });
    try {
      await migrate(drizzle(pre), { migrationsFolder: dir });
    } finally {
      await pre.end({ timeout: 5 });
    }
    pg = postgres(url, { max: 1, onnotice: () => {} });
    expect(await table()).toBe(0);
    // An environment in use: a user, an open intake draft and a configured value list.
    await pg`insert into app_user (id, entra_oid, upn, display_name)
      values ('01890000-0000-7000-8000-0000000000a1', 'oid-mcp04', 'kam.mcp04@example.test', 'MCP04 KAM')`;
    await pg`insert into quote_draft (id, owner_user_id, step, data)
      values (${DRAFT}, '01890000-0000-7000-8000-0000000000a1', 2, '{"market":"FOOD"}'::jsonb)`;
    await pg`insert into value_list (id, list_key, code, label, sort, provisional)
      values ('01890000-0000-7000-8000-0000000000b1', 'market', 'FOOD', 'Food', 10, true)`;
    await runMigrations(url);
  }, 240_000);

  afterAll(async () => {
    await pg?.end({ timeout: 5 });
    if (dir) rmSync(dir, { recursive: true, force: true });
    await dropAll(url);
  });

  it('creates the empty table and leaves the drafts as they were', async () => {
    expect(await table()).toBe(1);
    expect(
      (await pg<{ n: number }[]>`select count(*)::int as n from intake_field_source`)[0]!.n,
    ).toBe(0);
    const [draft] = await pg<{ data: unknown; step: number }[]>`
      select data, step from quote_draft where id = ${DRAFT}`;
    expect(draft).toEqual({ data: { market: 'FOOD' }, step: 2 });
  });

  it('adds the five source kinds, provisional, as the seed has them', async () => {
    expect(await kinds()).toEqual(KINDS.map((k) => ({ ...k, provisional: true, active: true })));
  });

  it('re-running the migration, or the whole upgrade, changes nothing; an Admin edit is kept', async () => {
    await pg`update value_list set label = 'Customer e-mail', provisional = false
      where list_key = 'intake_source_kind' and code = 'email'`;
    const before = await kinds();
    // The value-list key check belongs to the latest migration that widened it (FB-57's 0080 added
    // `time_extension_reason`); re-adding 0072's narrower check on today's database would rightly refuse
    // the later list's rows. So the re-run skips those two statements and re-runs everything else.
    const statements = MIGRATION.split('--> statement-breakpoint');
    const kept = statements.filter((s) => !s.includes('value_list_list_key_check'));
    // Exactly the drop and the re-add of that one check.
    expect(statements.length - kept.length).toBe(2);
    await pg.unsafe(kept.join('--> statement-breakpoint'));
    await runMigrations(url);
    expect(await kinds()).toEqual(before);
    expect(before[0]).toMatchObject({
      code: 'email',
      label: 'Customer e-mail',
      provisional: false,
    });
  }, 120_000);

  it('a database with no value lists yet gets no kinds from the migration (the seed adds them)', async () => {
    await pg
      .begin(async (tx) => {
        await tx`delete from value_list`;
        await tx.unsafe(MIGRATION);
        expect(await tx`select 1 from value_list`).toHaveLength(0);
        throw new Error('rollback');
      })
      .catch((err: Error) => {
        if (err.message !== 'rollback') throw err;
      });
  });
});

describe('intake_field_source (seeded test database)', () => {
  const { db } = testDb();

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

  const draftFor = async (owner: string) => {
    const id = uuidv7();
    await db.execute(sql`insert into quote_draft (id, owner_user_id, step, data)
      values (${id}, ${owner}, 2, '{}'::jsonb)`);
    return id;
  };
  const source = (
    over: Partial<{
      draft: string | null;
      quote: string | null;
      note: string;
      at: string | null;
      by: string | null;
      reason: string | null;
    }>,
    filler: string,
  ) => {
    const id = uuidv7();
    return {
      id,
      insert: (tx: Tx | typeof db) =>
        tx.execute(sql`insert into intake_field_source
          (id, draft_id, quote_id, field_key, source_kind, source_note, client_app, filled_by, filled_at,
           cleared_at, cleared_by, cleared_reason)
          values (${id}, ${over.draft ?? null}, ${over.quote ?? null}, 'market', 'email',
            ${over.note ?? 'RFQ email, 3 Nov'}, 'mcp-local', ${filler}, now(),
            ${over.at ?? null}, ${over.by ?? null}, ${over.reason ?? null})`),
    };
  };

  it('has Fabric-safe columns only (text, uuid, timestamptz)', async () => {
    const cols = await raw<{ column_name: string; data_type: string; is_nullable: string }>(
      db as never,
      sql`select column_name, data_type, is_nullable from information_schema.columns
          where table_name = 'intake_field_source' order by column_name`,
    );
    expect(
      Object.fromEntries(cols.map((c) => [c.column_name, [c.data_type, c.is_nullable]])),
    ).toEqual({
      cleared_at: ['timestamp with time zone', 'YES'],
      cleared_by: ['uuid', 'YES'],
      cleared_reason: ['text', 'YES'],
      client_app: ['text', 'NO'],
      created_at: ['timestamp with time zone', 'NO'],
      created_by: ['uuid', 'YES'],
      draft_id: ['uuid', 'YES'],
      field_key: ['text', 'NO'],
      filled_at: ['timestamp with time zone', 'NO'],
      filled_by: ['uuid', 'NO'],
      id: ['uuid', 'NO'],
      item_key: ['text', 'YES'],
      quote_id: ['uuid', 'YES'],
      source_kind: ['text', 'NO'],
      source_note: ['text', 'NO'],
      updated_at: ['timestamp with time zone', 'NO'],
    });
  });

  it('checks the note, the reason, the cleared triple and that a row has an owner unless cleared', async () => {
    const kam = persona('kam').id;
    const draft = await draftFor(kam);
    try {
      const now = new Date().toISOString();
      await rolledBack(async (tx) => {
        await source({ draft, note: 'x'.repeat(200) }, kam).insert(tx);
        await source({ draft, at: now, by: kam, reason: 'edited' }, kam).insert(tx);
        // Orphaned by a discard: allowed once cleared.
        await source({ at: now, by: kam, reason: 'discarded' }, kam).insert(tx);
      });
      for (const bad of [
        { draft, note: '' },
        { draft, note: 'x'.repeat(201) },
        { draft, at: now, by: kam, reason: 'deleted' },
        { draft, at: now, by: kam },
        { draft, at: now, reason: 'edited' },
        { draft, reason: 'edited' },
        {},
      ]) {
        await rolledBack(async (tx) => {
          expect(await pgError(source(bad, kam).insert(tx)), JSON.stringify(bad)).toBe('23514');
        });
      }
    } finally {
      await db.execute(sql`delete from quote_draft where id = ${draft}`);
    }
  });

  describe('row-level security', () => {
    it('is enabled and forced; the app may not delete or truncate', async () => {
      const [cls] = await raw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        db as never,
        sql`select relrowsecurity, relforcerowsecurity from pg_class where relname = 'intake_field_source'`,
      );
      expect(cls).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      const policies = await raw<{ policyname: string; cmd: string }>(
        db as never,
        sql`select policyname, cmd from pg_policies where tablename = 'intake_field_source' order by policyname`,
      );
      expect(policies).toEqual([
        { policyname: 'intake_field_source_insert', cmd: 'INSERT' },
        { policyname: 'intake_field_source_migrator', cmd: 'ALL' },
        { policyname: 'intake_field_source_read', cmd: 'SELECT' },
        { policyname: 'intake_field_source_readonly', cmd: 'SELECT' },
        { policyname: 'intake_field_source_update', cmd: 'UPDATE' },
      ]);
      const [grants] = await raw<{ del: boolean; trunc: boolean; upd: boolean; ins: boolean }>(
        db as never,
        sql`select has_table_privilege('ccq_app', 'intake_field_source', 'DELETE') as del,
                   has_table_privilege('ccq_app', 'intake_field_source', 'TRUNCATE') as trunc,
                   has_table_privilege('ccq_app', 'intake_field_source', 'UPDATE') as upd,
                   has_table_privilege('ccq_app', 'intake_field_source', 'INSERT') as ins`,
      );
      expect(grants).toEqual({ del: false, trunc: false, upd: true, ins: true });
    });

    it('a draft row: its KAM and Admin read it; another KAM does not; only its KAM writes', async () => {
      const owner = persona('kam-owner').id;
      const draft = await draftFor(owner);
      const row = source({ draft }, owner);
      try {
        // Only the draft's own KAM may insert on it (another KAM and Admin may not).
        expect(await pgError(asPersona(db, 'kam', (tx) => row.insert(tx)))).toBe('42501');
        expect(await pgError(asPersona(db, 'admin', (tx) => row.insert(tx)))).toBe('42501');
        await asPersona(db, 'kam-owner', (tx) => row.insert(tx));
        const sees = (key: Parameters<typeof asPersona>[1]) =>
          asPersona(
            db,
            key,
            async (tx) =>
              (
                await raw<{ id: string }>(
                  tx,
                  sql`select id from intake_field_source where id = ${row.id}`,
                )
              ).length,
          );
        expect(await sees('kam-owner')).toBe(1);
        expect(await sees('admin')).toBe(1);
        expect(await sees('kam')).toBe(0);
        expect(await sees('eng-lead')).toBe(0);
        // Admin reads but does not clear it.
        const cleared = await asPersona(db, 'admin', async (tx) =>
          raw<{ id: string }>(
            tx,
            sql`update intake_field_source set cleared_at = now(), cleared_by = ${persona('admin').id},
                cleared_reason = 'edited' where id = ${row.id} returning id`,
          ),
        );
        expect(cleared).toEqual([]);
        // Nobody in the app deletes it.
        expect(
          await pgError(
            asPersona(db, 'kam-owner', (tx) =>
              tx.execute(sql`delete from intake_field_source where id = ${row.id}`),
            ),
          ),
        ).toBe('42501');
      } finally {
        await db.execute(sql`delete from intake_field_source where id = ${row.id}`);
        await db.execute(sql`delete from quote_draft where id = ${draft}`);
      }
    });

    it('a submitted row is read as its quote is', async () => {
      const owner = persona('kam-owner');
      const quotes = await raw<{ id: string; kam_user_id: string }>(
        db as never,
        sql`select id, kam_user_id from quote order by quote_number`,
      );
      const own = quotes.find((q) => q.kam_user_id === owner.id)!.id;
      const other = quotes.find((q) => q.kam_user_id !== owner.id)!.id;
      const draft = await draftFor(owner.id);
      const rows = [
        source({ draft, quote: own }, owner.id),
        source({ draft, quote: other }, owner.id),
      ];
      try {
        for (const r of rows) await r.insert(db);
        const seen = (key: Parameters<typeof asPersona>[1]) =>
          asPersona(db, key, async (tx) =>
            (
              await raw<{ id: string }>(
                tx,
                sql`select id from intake_field_source where id in (${rows[0]!.id}, ${rows[1]!.id})`,
              )
            ).map((r) => r.id),
          );
        // Owner scope: the KAM's own quote only (as quote RLS), though both rows name their draft.
        expect(await seen('kam-owner')).toEqual([rows[0]!.id]);
        // An all-scope Engineering lead reads both quotes, so both rows.
        expect((await seen('eng-lead')).sort()).toEqual([rows[0]!.id, rows[1]!.id].sort());
      } finally {
        await db.execute(
          sql`delete from intake_field_source where id in (${rows[0]!.id}, ${rows[1]!.id})`,
        );
        await db.execute(sql`delete from quote_draft where id = ${draft}`);
      }
    });

    it('discarding: the KAM clears the rows, the draft delete sets draft_id null, only Admin reads them', async () => {
      const owner = persona('kam-owner').id;
      const draft = await draftFor(owner);
      const row = source({ draft }, owner);
      try {
        await asPersona(db, 'kam-owner', async (tx) => {
          await row.insert(tx);
          await tx.execute(sql`update intake_field_source set cleared_at = now(), cleared_by = ${owner},
            cleared_reason = 'discarded' where draft_id = ${draft}`);
          await tx.execute(sql`delete from quote_draft where id = ${draft}`);
        });
        const [after] = await raw<{ draft_id: string | null; cleared_reason: string }>(
          db as never,
          sql`select draft_id, cleared_reason from intake_field_source where id = ${row.id}`,
        );
        expect(after).toEqual({ draft_id: null, cleared_reason: 'discarded' });
        const sees = (key: Parameters<typeof asPersona>[1]) =>
          asPersona(
            db,
            key,
            async (tx) =>
              (
                await raw<{ id: string }>(
                  tx,
                  sql`select id from intake_field_source where id = ${row.id}`,
                )
              ).length,
          );
        expect(await sees('admin')).toBe(1);
        for (const key of ['kam-owner', 'kam', 'leadership'] as const) {
          expect(await sees(key), key).toBe(0);
        }
      } finally {
        await db.execute(sql`delete from intake_field_source where id = ${row.id}`);
        await db.execute(sql`delete from quote_draft where id = ${draft}`);
      }
    });

    it('as the app, a row is cleared once and moves only to its draft’s quote; nothing else is rewritten', async () => {
      const owner = persona('kam-owner').id;
      const quotes = await raw<{ id: string; kam_user_id: string }>(
        db as never,
        sql`select id, kam_user_id from quote order by quote_number`,
      );
      const own = quotes.find((q) => q.kam_user_id === owner)!.id;
      const other = quotes.find((q) => q.id !== own)!.id;
      const draft = await draftFor(owner);
      await db.execute(
        sql`update quote_draft set submitted_quote_id = ${own}, submitted_at = now() where id = ${draft}`,
      );
      const row = source({ draft }, owner);
      const upd = (key: Parameters<typeof asPersona>[1], set: ReturnType<typeof sql>) =>
        pgError(
          asPersona(db, key, (tx) =>
            tx.execute(sql`update intake_field_source set ${set} where id = ${row.id}`),
          ),
        );
      try {
        await row.insert(db);
        // On the draft: no retargeting to another quote, no re-keying without the move.
        expect(await upd('kam-owner', sql`quote_id = ${other}`)).toBe('23514');
        expect(await upd('kam-owner', sql`item_key = 'x'`)).toBe('23514');
        expect(await upd('kam-owner', sql`draft_id = null`)).toBe('23514');
        // The submit's move: to the quote the draft was submitted as, the item key with it.
        expect(await upd('kam-owner', sql`quote_id = ${own}, item_key = null`)).toBeUndefined();
        // On the quote, as anyone who may see it (an all-scope engineering lead): nothing is rewritten.
        for (const set of [
          sql`quote_id = ${other}`,
          sql`quote_id = null`,
          sql`draft_id = null`,
          sql`item_key = 'x'`,
          sql`field_key = 'resin'`,
          sql`source_kind = 'drawing'`,
          sql`source_note = 'rewritten'`,
          sql`client_app = 'web'`,
          sql`filled_by = ${persona('eng-lead').id}`,
          sql`filled_at = now() - interval '1 day'`,
        ]) {
          expect(await upd('eng-lead', set)).toBe('23514');
        }
        // Cleared once; never un-cleared or cleared again.
        expect(
          await upd(
            'kam-owner',
            sql`cleared_at = now(), cleared_by = ${owner}, cleared_reason = 'edited'`,
          ),
        ).toBeUndefined();
        expect(
          await upd('kam-owner', sql`cleared_at = null, cleared_by = null, cleared_reason = null`),
        ).toBe('23514');
        expect(await upd('kam-owner', sql`cleared_reason = 'replaced'`)).toBe('23514');
        expect(await upd('eng-lead', sql`cleared_at = now()`)).toBe('23514');
        const [after] = await raw<{
          quote_id: string;
          source_note: string;
          cleared_reason: string;
        }>(
          db as never,
          sql`select quote_id, source_note, cleared_reason from intake_field_source where id = ${row.id}`,
        );
        expect(after).toEqual({
          quote_id: own,
          source_note: 'RFQ email, 3 Nov',
          cleared_reason: 'edited',
        });
      } finally {
        await db.execute(sql`delete from intake_field_source where id = ${row.id}`);
        await db.execute(sql`delete from quote_draft where id = ${draft}`);
      }
    });

    it('an open row cannot outlive its draft: deleting the draft first is refused', async () => {
      const owner = persona('kam-owner').id;
      const draft = await draftFor(owner);
      const row = source({ draft }, owner);
      try {
        await row.insert(db);
        expect(await pgError(db.execute(sql`delete from quote_draft where id = ${draft}`))).toBe(
          '23514',
        );
      } finally {
        await db.execute(sql`delete from intake_field_source where id = ${row.id}`);
        await db.execute(sql`delete from quote_draft where id = ${draft}`);
      }
    });
  });
});
