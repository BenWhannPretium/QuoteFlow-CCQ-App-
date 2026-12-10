import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS_DIR, dropAll, ensureDatabase, runMigrations } from '../src/migrate';
import { AUDIT_ACTIONS } from '../src/schema/enums';

/**
 * MCP-07: `tool_call` in `audit_event_action_check`, on a database that already has audit rows.
 *
 * The database is migrated with the build before MCP-07 (every migration before `_mcp_tool_call_audit`) and
 * given audit rows, then upgraded with this build's `runMigrations`, as a deploy does. The new action is then
 * accepted (it was refused before), the old rows are exactly as they were, re-running the migration changes
 * nothing, audit_event is still append-only and its Fabric copy trigger still runs.
 */
interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

const TAG_SUFFIX = '_mcp_tool_call_audit';
const journal = JSON.parse(readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, 'utf8')) as Journal;
const FILE = readdirSync(MIGRATIONS_DIR).find((f) => f.endsWith(`${TAG_SUFFIX}.sql`))!;
const MIGRATION = readFileSync(join(MIGRATIONS_DIR, FILE), 'utf8');
const MCP07_AT = journal.entries.findIndex((e) => e.tag.endsWith(TAG_SUFFIX));

const url = (() => {
  const u = new URL(process.env.DB_TEST_URL!);
  u.pathname = `${u.pathname}_mcp07`;
  return u.toString();
})();

let sql: postgres.Sql;
let dir: string;

const oldRows = () =>
  sql<{ id: string; row: Record<string, unknown> }[]>`
    select id, to_jsonb(a) as row from audit_event a where entity = 'mcp07_test' order by id`;
const fabricRows = () =>
  sql<{ audit_event_id: string }[]>`
    select f.audit_event_id from audit_event_fabric f
    join audit_event a on a.id = f.audit_event_id where a.entity = 'mcp07_test' order by 1`;
/** The CHECK's definition, as Postgres prints it. */
const check = async () =>
  (
    await sql<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid = 'public.audit_event'::regclass and conname = 'audit_event_action_check'`
  ).map((r) => r.def);
const applied = async () =>
  (await sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`)[0]!.n;
const triggers = async () =>
  (
    await sql<{ tgname: string }[]>`
      select tgname from pg_trigger where tgrelid = 'public.audit_event'::regclass and not tgisinternal
      order by tgname`
  ).map((r) => r.tgname);
const columns = async () =>
  (
    await sql<{ column_name: string; data_type: string }[]>`
      select column_name, data_type from information_schema.columns
      where table_schema = 'public' and table_name = 'audit_event' order by ordinal_position`
  ).map((r) => `${r.column_name}:${r.data_type}`);

const errorCode = async (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (err: { code?: string }) => err.code,
  );

const insertToolCall = (id: string) => sql`
  insert into audit_event (id, actor_roles, action, entity, entity_id, after, client_app)
  values (${id}, '{KAM}', 'tool_call', 'mcp07_test', 'get_quote',
    '{"ok":true,"innerRequestIds":[],"argumentKeys":["quoteNumber"]}', 'client-id')`;

let before: Awaited<ReturnType<typeof oldRows>>;
let triggersBefore: string[];
let columnsBefore: string[];

beforeAll(async () => {
  expect(MCP07_AT, 'MCP-07 is in the journal').toBeGreaterThan(0);
  await ensureDatabase(url);
  await dropAll(url);

  // The build before MCP-07: the same migrations folder, its journal cut just before MCP-07's entry.
  dir = mkdtempSync(join(tmpdir(), 'ccq-mcp07-'));
  cpSync(MIGRATIONS_DIR, dir, { recursive: true });
  writeFileSync(
    `${dir}/meta/_journal.json`,
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, MCP07_AT) }),
  );
  const pre = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(pre), { migrationsFolder: dir });
  } finally {
    await pre.end({ timeout: 5 });
  }

  sql = postgres(url, { max: 1, onnotice: () => {} });
  // Before the upgrade the action is refused by the CHECK.
  expect(await errorCode(insertToolCall('01890000-0000-7000-8000-000000000070'))).toBe('23514');
  await sql`
    insert into audit_event (id, at, actor_roles, action, entity, entity_id, before, after, ip, user_agent, request_id, client_app)
    values
      ('01890000-0000-7000-8000-000000000071', '2026-12-01T10:00:00Z', '{KAM}', 'sign_in', 'mcp07_test', 'u1', null, null, '10.0.0.1', 'Browser/1', 'req-1', 'web'),
      ('01890000-0000-7000-8000-000000000072', '2026-12-01T10:05:00Z', '{KAM}', 'update', 'mcp07_test', 'q1', '{"a":1}', '{"a":2}', '10.0.0.2', 'Assistant/1', 'req-2', 'client-id'),
      ('01890000-0000-7000-8000-000000000073', '2026-12-01T10:10:00Z', '{}', 'create', 'mcp07_test', null, null, '{"job":"sf_writeback"}', null, null, null, null)`;
  before = await oldRows();
  expect(before).toHaveLength(3);
  triggersBefore = await triggers();
  columnsBefore = await columns();

  // This build, as a deploy runs it.
  await runMigrations(url);
}, 240_000);

afterAll(async () => {
  await sql?.end({ timeout: 5 });
  if (dir) rmSync(dir, { recursive: true, force: true });
  await dropAll(url);
});

describe('migration MCP-07 on a database with audit rows', () => {
  it('allows exactly the actions in AUDIT_ACTIONS, tool_call included', async () => {
    const [def] = await check();
    expect(def).toBeDefined();
    for (const action of AUDIT_ACTIONS) expect(def).toContain(`'${action}'`);
    expect(AUDIT_ACTIONS).toContain('tool_call');
    expect(await applied()).toBe(journal.entries.length);
  });

  it('accepts a tool_call row, and still refuses an action not in the list', async () => {
    await insertToolCall('01890000-0000-7000-8000-000000000074');
    expect(
      await errorCode(
        sql`insert into audit_event (id, actor_roles, action, entity)
            values ('01890000-0000-7000-8000-000000000075', '{KAM}', 'tool_cal', 'mcp07_test')`,
      ),
    ).toBe('23514');
  });

  it('leaves the old rows exactly as they were, and the columns and triggers unchanged', async () => {
    const after = (await oldRows()).filter((r) => before.some((b) => b.id === r.id));
    expect(after).toEqual(before);
    expect(await columns()).toEqual(columnsBefore);
    expect(await triggers()).toEqual(triggersBefore);
  });

  it('re-running the migration, or the whole upgrade, changes nothing', async () => {
    const defBefore = await check();
    await sql.unsafe(MIGRATION);
    await runMigrations(url);
    expect(await applied()).toBe(journal.entries.length);
    expect(await check()).toEqual(defBefore);
    expect((await oldRows()).filter((r) => before.some((b) => b.id === r.id))).toEqual(before);
  }, 120_000);

  it('audit_event is still append-only: an UPDATE or DELETE is refused', async () => {
    expect(
      await errorCode(sql`update audit_event set action = 'tool_call' where entity = 'mcp07_test'`),
    ).toBe('42501');
    expect(await errorCode(sql`delete from audit_event where entity = 'mcp07_test'`)).toBe('42501');
  });

  it('the Fabric copy trigger still runs: one JSON copy per row, the tool_call row included', async () => {
    expect(await fabricRows()).toHaveLength(4);
  });
});
