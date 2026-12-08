import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS_DIR, dropAll, ensureDatabase, runMigrations } from '../src/migrate';

/**
 * MCP-02 (plan P0-4): `audit_event.client_app` on a database that already has audit rows.
 *
 * The database is migrated with the build before MCP-02 (every migration up to the one before
 * `_mcp_audit_client_app`) and given audit rows, then upgraded with this build's `runMigrations`, as a
 * deploy does. The column appears, the old rows are null there and otherwise unchanged (no backfill: audit
 * rows are never updated), re-running the migration changes nothing, and audit_event is still append-only.
 */
interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

const TAG_SUFFIX = '_mcp_audit_client_app';
const journal = JSON.parse(readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, 'utf8')) as Journal;
const FILE = readdirSync(MIGRATIONS_DIR).find((f) => f.endsWith(`${TAG_SUFFIX}.sql`))!;
const MIGRATION = readFileSync(join(MIGRATIONS_DIR, FILE), 'utf8');
const MCP02_AT = journal.entries.findIndex((e) => e.tag.endsWith(TAG_SUFFIX));

const url = (() => {
  const u = new URL(process.env.DB_TEST_URL!);
  u.pathname = `${u.pathname}_mcp02`;
  return u.toString();
})();

let sql: postgres.Sql;
let dir: string;

/** Every column of the pre-existing rows but client_app, as JSON, for an exact before/after compare. */
const oldRows = () =>
  sql<{ id: string; row: Record<string, unknown>; client_app: string | null }[]>`
    select id, to_jsonb(a) - 'client_app' as row, to_jsonb(a)->>'client_app' as client_app
    from audit_event a where entity = 'mcp02_test' order by id`;
const fabricRows = () =>
  sql<{ audit_event_id: string }[]>`
    select f.audit_event_id from audit_event_fabric f
    join audit_event a on a.id = f.audit_event_id where a.entity = 'mcp02_test' order by 1`;
const column = async () =>
  (
    await sql<{ data_type: string; is_nullable: string; comment: string | null }[]>`
      select c.data_type, c.is_nullable,
        col_description('public.audit_event'::regclass, c.ordinal_position::int) as comment
      from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'audit_event' and c.column_name = 'client_app'`
  )[0];
const applied = async () =>
  (await sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`)[0]!.n;

let before: Awaited<ReturnType<typeof oldRows>>;

beforeAll(async () => {
  // MCP-04: later migrations exist now, so the build before MCP-02 is every entry before it (not the
  // journal without it, which would apply a later one first and then skip MCP-02's older `when`).
  expect(MCP02_AT, 'MCP-02 is in the journal').toBeGreaterThan(0);
  await ensureDatabase(url);
  await dropAll(url);

  // The build before MCP-02: the same migrations folder, its journal cut just before MCP-02's entry.
  dir = mkdtempSync(join(tmpdir(), 'ccq-mcp02-'));
  cpSync(MIGRATIONS_DIR, dir, { recursive: true });
  writeFileSync(
    `${dir}/meta/_journal.json`,
    JSON.stringify({
      ...journal,
      entries: journal.entries.slice(0, MCP02_AT),
    }),
  );
  const pre = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(pre), { migrationsFolder: dir });
  } finally {
    await pre.end({ timeout: 5 });
  }

  sql = postgres(url, { max: 1, onnotice: () => {} });
  expect(await column()).toBeUndefined();
  // Audit rows written before MCP-02: a sign-in, a view with a quote id of none, a change with JSON.
  await sql`
    insert into audit_event (id, at, actor_roles, action, entity, entity_id, before, after, ip, user_agent, request_id)
    values
      ('01890000-0000-7000-8000-000000000001', '2026-11-01T10:00:00Z', '{KAM}', 'sign_in', 'mcp02_test', 'u1', null, null, '10.0.0.1', 'Browser/1', 'req-1'),
      ('01890000-0000-7000-8000-000000000002', '2026-11-01T10:05:00Z', '{Engineer}', 'update', 'mcp02_test', 'q1', '{"a":1}', '{"a":2}', '10.0.0.2', 'Browser/2', 'req-2'),
      ('01890000-0000-7000-8000-000000000003', '2026-11-01T10:10:00Z', '{}', 'create', 'mcp02_test', null, null, '{"job":"sf_writeback"}', null, null, null)`;
  before = await oldRows();
  expect(before).toHaveLength(3);

  // This build, as a deploy runs it.
  await runMigrations(url);
}, 240_000);

afterAll(async () => {
  await sql?.end({ timeout: 5 });
  if (dir) rmSync(dir, { recursive: true, force: true });
  await dropAll(url);
});

describe('migration MCP-02 on a database with audit rows', () => {
  it('adds client_app as a nullable, documented text column', async () => {
    expect(await column()).toEqual({
      data_type: 'text',
      is_nullable: 'YES',
      comment: expect.stringContaining('which client made the request') as unknown,
    });
    expect(await applied()).toBe(journal.entries.length);
  });

  it('leaves the old rows null there and otherwise exactly as they were (no backfill)', async () => {
    const after = await oldRows();
    expect(after.map((r) => r.client_app)).toEqual([null, null, null]);
    expect(after.map((r) => r.row)).toEqual(before.map((r) => r.row));
    // Their Fabric JSON copies (written on insert) are still there, one per row.
    expect(await fabricRows()).toHaveLength(3);
  });

  it('re-running the migration, or the whole upgrade, changes nothing', async () => {
    await sql.unsafe(MIGRATION);
    await runMigrations(url);
    expect(await applied()).toBe(journal.entries.length);
    expect((await oldRows()).map((r) => r.row)).toEqual(before.map((r) => r.row));
    expect((await column())?.data_type).toBe('text');
  }, 120_000);

  it('audit_event is still append-only: an UPDATE (even of the new column) or DELETE is refused', async () => {
    const code = async (p: Promise<unknown>) =>
      p.then(
        () => undefined,
        (err: { code?: string }) => err.code,
      );
    expect(
      await code(sql`update audit_event set client_app = 'web' where entity = 'mcp02_test'`),
    ).toBe('42501');
    expect(await code(sql`delete from audit_event where entity = 'mcp02_test'`)).toBe('42501');
    expect((await oldRows()).map((r) => r.client_app)).toEqual([null, null, null]);
  });

  it('a new row records its client, and the Fabric copy trigger still runs', async () => {
    await sql`
      insert into audit_event (id, actor_roles, action, entity, after, client_app)
      values ('01890000-0000-7000-8000-000000000004', '{KAM}', 'view', 'mcp02_test', '{"q":1}', 'mcp-local')`;
    const [row] = await sql<{ client_app: string | null }[]>`
      select client_app from audit_event where id = '01890000-0000-7000-8000-000000000004'`;
    expect(row?.client_app).toBe('mcp-local');
    expect(await fabricRows()).toHaveLength(4);
  });
});
