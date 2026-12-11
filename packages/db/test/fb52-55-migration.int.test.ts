import { readdirSync, readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import {
  CAPITAL_TERMS_REQUIRED_DESCRIPTION,
  CAPITAL_TERMS_REQUIRED_DESCRIPTION_FB08,
  FB23_SETTING_DESCRIPTIONS,
  LEGAL_REVIEW_STAGE_DESCRIPTION,
  OFFER_TERMS_URL_DESCRIPTION,
  TOOLING_MARKUP_DEFAULT_PCT_DESCRIPTION,
} from '../seeds/config/settings';
import type { Tx } from '../src/client';

/**
 * Bundle D (FB-52 to FB-55) in existing environments, from the bundle's one migration (0077).
 *
 * Each step's config statements start at its "-- FB-5x: data." marker, so each describe below re-runs only
 * its own step's statements, in a rolled-back transaction, from the state an environment had before it:
 * a setting is inserted only where absent and an Admin-edited row is left alone, a re-run changes nothing,
 * and a database with no config yet is untouched (the seed inserts the same rows).
 */
const { db } = testDb();
const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find((f) =>
  f.endsWith('_fb52_55_final_review_offer.sql'),
)!;
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');

/** The statements of one step: from its "-- FB-5x: data." marker to the next step's heading. */
function stepStatements(step: string): string[] {
  const start = MIGRATION.indexOf(`-- FB-${step}: data.`);
  expect(start, `FB-${step} has a data marker`).toBeGreaterThan(-1);
  const rest = MIGRATION.slice(start);
  const end = rest.slice(1).search(/^-- ── FB-5\d/m);
  const part = end === -1 ? rest : rest.slice(0, end + 1);
  return part
    .split('--> statement-breakpoint')
    .filter((s) => s.replace(/--.*$/gm, '').trim() !== '');
}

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
const run = (step: string) => async (tx: Tx) => {
  for (const s of stepStatements(step)) await tx.execute(sql.raw(s));
};

const setting = (tx: Tx, key: string) =>
  raw<{ value: unknown; description: string; provisional: boolean; version: number }>(
    tx,
    sql`select value, description, provisional, version from app_setting where key = ${key}`,
  );

describe('bundle D migration', () => {
  it('drops, truncates and deletes nothing', () => {
    expect(MIGRATION).not.toMatch(/\b(DROP|TRUNCATE)\b/);
    expect(MIGRATION).not.toMatch(/\bDELETE\s+FROM\b/i);
  });

  it('a database with no config yet is untouched by every step (the seed inserts the rows)', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting`);
      for (const step of ['52', '53', '55']) await run(step)(tx);
      expect(await raw(tx, sql`select 1 from app_setting`)).toEqual([]);
    });
  });
});

describe('FB-52 migration (the Legal review at Commit & Hand Off)', () => {
  const KEY = 'legal_review_stage';
  const G6_BEFORE = [
    {
      field: 'handoff_record.cer_status',
      op: 'oneOf',
      value: ['approved', 'not_required'],
    },
    { field: 'handoff_record.completed_at', op: 'present' },
    { field: 'cer_proof_ok', op: 'equals', value: true },
  ];
  const G6_LEGAL = {
    anyOf: [
      { field: 'handoff_legal_review_required', op: 'equals', value: false },
      { field: 'legal_reviewed_on', op: 'present' },
    ],
  };
  const g6 = async (tx: Tx) =>
    (
      await raw<{ required_fields: unknown }>(
        tx,
        sql`select required_fields from gate_outcome_definition where gate_key = 'G6' and key = 'advance'`,
      )
    ).map((r) => r.required_fields);

  it('the seed and the migration hold the same setting row and G6 rule', async () => {
    expect(await setting(db as never, KEY)).toEqual([
      {
        value: 'COMMIT_HANDOFF',
        description: LEGAL_REVIEW_STAGE_DESCRIPTION,
        provisional: true,
        version: 1,
      },
    ]);
    expect(MIGRATION).toContain(LEGAL_REVIEW_STAGE_DESCRIPTION.replace(/'/g, "''"));
    const seeded = await g6(db as never);
    expect(seeded.length).toBeGreaterThan(0);
    for (const r of seeded) expect(r).toEqual([...G6_BEFORE, G6_LEGAL]);
  });

  it('adds the setting only where absent; an Admin-edited row is left alone; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting where key = ${KEY}`);
      await run('52')(tx);
      expect(await setting(tx, KEY)).toEqual([
        {
          value: 'COMMIT_HANDOFF',
          description: LEGAL_REVIEW_STAGE_DESCRIPTION,
          provisional: true,
          version: 1,
        },
      ]);
      await run('52')(tx);
      expect(await setting(tx, KEY)).toHaveLength(1);
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '"FINAL_REVIEW"'::jsonb, version = 2 where key = ${KEY}`,
      );
      await run('52')(tx);
      expect((await setting(tx, KEY))[0]).toMatchObject({ value: 'FINAL_REVIEW', version: 2 });
    });
  });

  it('adds the Legal rule to G6 Advance only while it is the FB-26 seed and unapproved; once', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update gate_outcome_definition set required_fields = ${JSON.stringify(G6_BEFORE)}::jsonb
            where gate_key = 'G6' and key = 'advance'`,
      );
      await run('52')(tx);
      for (const r of await g6(tx)) expect(r).toEqual([...G6_BEFORE, G6_LEGAL]);
      await run('52')(tx);
      for (const r of await g6(tx)) expect(r).toEqual([...G6_BEFORE, G6_LEGAL]);
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update gate_outcome_definition set required_fields = ${JSON.stringify(G6_BEFORE)}::jsonb,
              approved_at = now()
            where gate_key = 'G6' and key = 'advance'`,
      );
      await run('52')(tx);
      for (const r of await g6(tx)) expect(r).toEqual(G6_BEFORE);
    });
    await rolledBack(async (tx) => {
      // An Admin-edited rule (here: no CER proof check) is left alone.
      const edited = G6_BEFORE.slice(0, 2);
      await tx.execute(
        sql`update gate_outcome_definition set required_fields = ${JSON.stringify(edited)}::jsonb
            where gate_key = 'G6' and key = 'advance'`,
      );
      await run('52')(tx);
      for (const r of await g6(tx)) expect(r).toEqual(edited);
    });
  });
});

describe('FB-52 migration: capital_terms_required says "proposed agreement" (N1210-01)', () => {
  const KEY = 'capital_terms_required';
  const description = async (tx: Tx) =>
    (
      await raw<{ description: string }>(
        tx,
        sql`select description from app_setting where key = ${KEY}`,
      )
    )[0]?.description;

  it('the seed holds the new words; FB-08 words move to them, once; edited words are left alone', async () => {
    expect(await description(db as never)).toBe(CAPITAL_TERMS_REQUIRED_DESCRIPTION);
    expect(MIGRATION).toContain(CAPITAL_TERMS_REQUIRED_DESCRIPTION.replace(/'/g, "''"));
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set description = ${CAPITAL_TERMS_REQUIRED_DESCRIPTION_FB08} where key = ${KEY}`,
      );
      await run('52')(tx);
      expect(await description(tx)).toBe(CAPITAL_TERMS_REQUIRED_DESCRIPTION);
      await run('52')(tx);
      expect(await description(tx)).toBe(CAPITAL_TERMS_REQUIRED_DESCRIPTION);
    });
    await rolledBack(async (tx) => {
      await tx.execute(sql`update app_setting set description = 'Our words' where key = ${KEY}`);
      await run('52')(tx);
      expect(await description(tx)).toBe('Our words');
    });
  });
});

describe('FB-53 migration (the tooling markup: 15 % by default, Pricing owns it)', () => {
  const KEY = 'tooling_markup_default_pct';
  const asFb23Left = (tx: Tx) =>
    tx.execute(
      sql`update app_setting set value = '0'::jsonb, description = ${FB23_SETTING_DESCRIPTIONS.tooling_markup_default_pct},
            version = 1, approved_at = null where key = ${KEY}`,
    );

  it('the seed and the migration hold the same row', async () => {
    expect(await setting(db as never, KEY)).toEqual([
      {
        value: 15,
        description: TOOLING_MARKUP_DEFAULT_PCT_DESCRIPTION,
        provisional: true,
        version: 1,
      },
    ]);
    expect(MIGRATION).toContain(TOOLING_MARKUP_DEFAULT_PCT_DESCRIPTION.replace(/'/g, "''"));
  });

  it('moves the FB-23 seed (0, unedited, unapproved) to 15 with the new words; a re-run changes nothing', async () => {
    await rolledBack(async (tx) => {
      await asFb23Left(tx);
      await run('53')(tx);
      expect(await setting(tx, KEY)).toEqual([
        {
          value: 15,
          description: TOOLING_MARKUP_DEFAULT_PCT_DESCRIPTION,
          provisional: true,
          version: 1,
        },
      ]);
      await run('53')(tx);
      expect((await setting(tx, KEY))[0]).toMatchObject({ value: 15, version: 1 });
    });
  });

  it('leaves an approved row, an Admin-edited row and an Admin-chosen value alone', async () => {
    await rolledBack(async (tx) => {
      await asFb23Left(tx);
      await tx.execute(sql`update app_setting set approved_at = now() where key = ${KEY}`);
      await run('53')(tx);
      expect((await setting(tx, KEY))[0]).toMatchObject({ value: 0 });
    });
    await rolledBack(async (tx) => {
      // An Admin saved 0 deliberately (version 2).
      await asFb23Left(tx);
      await tx.execute(sql`update app_setting set version = 2 where key = ${KEY}`);
      await run('53')(tx);
      expect((await setting(tx, KEY))[0]).toMatchObject({ value: 0, version: 2 });
    });
    await rolledBack(async (tx) => {
      await asFb23Left(tx);
      await tx.execute(sql`update app_setting set value = '20'::jsonb where key = ${KEY}`);
      await run('53')(tx);
      expect((await setting(tx, KEY))[0]).toMatchObject({ value: 20 });
    });
  });

  it('the new column is on the populated pricing table, empty, 0 to 100', async () => {
    const [counts] = await raw<{ rows: string; set: string }>(
      db as never,
      sql`select count(*) as rows, count(tooling_markup_pct) as set from pricing_record`,
    );
    expect(Number(counts!.rows)).toBeGreaterThan(0);
    expect(Number(counts!.set)).toBe(0);
    await rolledBack(async (tx) => {
      await expect(
        tx.execute(sql`update pricing_record set tooling_markup_pct = 100.01`),
      ).rejects.toThrow();
    });
  });
});

describe('FB-55 migration (the offer letter: contact, payment wording, up-front box, terms link)', () => {
  const URL_KEY = 'offer_terms_url';
  const TEMPLATE_KEY = 'offer_letter_template';
  /** The template's two JSON literals in the FB-55 statement: the new value, and FB-23's it replaces. */
  const [fb55Json, fb23Json] = (() => {
    const update = stepStatements('55').find((x) => x.includes(`'${TEMPLATE_KEY}'`))!;
    const literals = [...update.matchAll(/'((?:[^']|'')*)'::jsonb/g)].map((m) =>
      m[1]!.replace(/''/g, "'"),
    );
    expect(literals).toHaveLength(2);
    return literals as [string, string];
  })();
  const template = (tx: Tx) =>
    raw<{ value: { templateVersion: string }; version: number }>(
      tx,
      sql`select value, version from app_setting where key = ${TEMPLATE_KEY}`,
    );
  const asFb23Left = (tx: Tx) =>
    tx.execute(
      sql`update app_setting set value = ${fb23Json}::jsonb, version = 1, approved_at = null
            where key = ${TEMPLATE_KEY}`,
    );

  it('the seed and the migration hold the same rows', async () => {
    expect(await setting(db as never, URL_KEY)).toEqual([
      { value: '', description: OFFER_TERMS_URL_DESCRIPTION, provisional: true, version: 1 },
    ]);
    expect(MIGRATION).toContain(OFFER_TERMS_URL_DESCRIPTION.replace(/'/g, "''"));
    const [seeded] = await template(db as never);
    expect(seeded!.value).toEqual(JSON.parse(fb55Json) as unknown);
    expect(JSON.parse(fb23Json) as unknown).toMatchObject({ templateVersion: 'fb23-2026-11-19' });
  });

  it('adds the terms link setting only where absent; an Admin-set link is left alone', async () => {
    await rolledBack(async (tx) => {
      await tx.execute(sql`delete from app_setting where key = ${URL_KEY}`);
      await run('55')(tx);
      expect(await setting(tx, URL_KEY)).toEqual([
        { value: '', description: OFFER_TERMS_URL_DESCRIPTION, provisional: true, version: 1 },
      ]);
      await run('55')(tx);
      expect(await setting(tx, URL_KEY)).toHaveLength(1);
    });
    await rolledBack(async (tx) => {
      await tx.execute(
        sql`update app_setting set value = '"https://example.com/terms"'::jsonb, version = 2
              where key = ${URL_KEY}`,
      );
      await run('55')(tx);
      expect((await setting(tx, URL_KEY))[0]).toMatchObject({
        value: 'https://example.com/terms',
        version: 2,
      });
    });
  });

  it('moves the template from the FB-23 seed only while unedited and unapproved; once', async () => {
    await rolledBack(async (tx) => {
      await asFb23Left(tx);
      await run('55')(tx);
      expect(await template(tx)).toEqual([{ value: JSON.parse(fb55Json) as unknown, version: 2 }]);
      await run('55')(tx);
      expect((await template(tx))[0]).toMatchObject({ version: 2 });
    });
    await rolledBack(async (tx) => {
      await asFb23Left(tx);
      await tx.execute(sql`update app_setting set approved_at = now() where key = ${TEMPLATE_KEY}`);
      await run('55')(tx);
      expect((await template(tx))[0]!.value.templateVersion).toBe('fb23-2026-11-19');
    });
    await rolledBack(async (tx) => {
      // An Admin edited the FB-23 wording: their template is left alone.
      await asFb23Left(tx);
      await tx.execute(
        sql`update app_setting set value = jsonb_set(value, '{title}', '"Our offer"'), version = 2
              where key = ${TEMPLATE_KEY}`,
      );
      await run('55')(tx);
      expect((await template(tx))[0]).toMatchObject({
        value: { templateVersion: 'fb23-2026-11-19', title: 'Our offer' },
        version: 2,
      });
    });
  });

  it('the contact column is on the populated quote table, empty, 1 to 120 characters', async () => {
    const [counts] = await raw<{ rows: string; set: string }>(
      db as never,
      sql`select count(*) as rows, count(customer_contact_name) as set from quote`,
    );
    expect(Number(counts!.rows)).toBeGreaterThan(0);
    expect(Number(counts!.set)).toBe(0);
    await rolledBack(async (tx) => {
      await expect(tx.execute(sql`update quote set customer_contact_name = ''`)).rejects.toThrow();
    });
    await rolledBack(async (tx) => {
      await expect(
        tx.execute(sql`update quote set customer_contact_name = ${'x'.repeat(121)}`),
      ).rejects.toThrow();
    });
  });
});
