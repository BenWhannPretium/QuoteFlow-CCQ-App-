import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DEV_CLIENT_HEADER,
  DEV_USER_HEADER,
  IntakeDraft,
  MeResponse,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
} from '@ccq/contracts';
import { schema, withRequestContext, type DbClient } from '@ccq/db';
import type { Role } from '@ccq/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { HTTPMethods, InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole, personaFor } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * MCP-04 (plan P0-4): where each assistant-filled intake answer came from (`intake_field_source`).
 *
 * Every request goes through the real dev sign-in: the KAM persona from the web app, or the same persona
 * with `x-dev-client: mcp-local` (an assistant). Nothing sets the channel by hand.
 *
 * - An assistant's save stores its sources (request and item fields) and audits them; a web save with
 *   `sources` is 422 and saves nothing; a source must name an answer the save sets, an item the draft
 *   holds and an active kind.
 * - A person's real change clears the answer's source (`edited`); the wizard's autosave resending the
 *   same values clears nothing; an assistant setting it again clears it (`replaced`), with or without a
 *   new source; removing the item clears its sources.
 * - Submit moves the open rows to the quote (items mapped to quote items, `draft_id` kept); cleared rows
 *   stay with the draft. A rework's resubmit clears the quote's earlier source on an answer it changed.
 * - Discarding an assistant-filled draft works (204), and its sources stay, cleared and orphaned, for
 *   Admin only.
 * - Who may call the route is unchanged (the permission and the agent allow-list).
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let filesRoot: string;
const clock = new Date('2026-12-07T15:00:00Z');

const KAM = () => personaFor('KAM');
let free: string[] = [];
const nextFree = () => {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  return id;
};

/** A request as the KAM, from the web app or from their assistant (the local MCP server). */
function as(client: 'web' | 'agent', method: HTTPMethods, url: string, payload?: unknown) {
  const opts: InjectOptions = {
    method,
    url,
    headers: {
      [DEV_USER_HEADER]: KAM(),
      ...(client === 'agent' ? { [DEV_CLIENT_HEADER]: 'mcp-local' } : {}),
    },
  };
  if (payload !== undefined) opts.payload = payload as NonNullable<InjectOptions['payload']>;
  return app.inject(opts);
}
const agent = (method: HTTPMethods, url: string, payload?: unknown) =>
  as('agent', method, url, payload);
const web = (method: HTTPMethods, url: string, payload?: unknown) =>
  as('web', method, url, payload);
const draftUrl = (id: string) => `/api/v1/quotes/drafts/${id}`;
const problemCode = (res: { json: () => unknown }) => (res.json() as { code?: string }).code;

const userIdOf = async (role: Role) => {
  const me = MeResponse.parse((await asRole(app, role).get('/api/v1/me')).json());
  return { id: me.user.id, roles: me.roles as Role[] };
};

async function prefill(sfOpportunityId: string): Promise<IntakeDraftData> {
  const res = await web('GET', `/api/v1/salesforce/opportunities/${sfOpportunityId}`);
  expect(res.statusCode, res.body).toBe(200);
  const sf = SfOpportunityDetail.parse(res.json());
  const shipTo = sf.account?.shipTo ?? {
    line1: '1 Test St',
    city: 'Testville',
    state: 'MO',
    postal: '63101',
    country: 'US',
  };
  return {
    sfOpportunityId,
    sfOpportunityName: sf.opportunity.name,
    customer: {
      status: 'existing',
      sfAccountId: sf.account?.id ?? sf.opportunity.accountId,
      name: sf.account?.name ?? sf.opportunity.accountName,
    },
    shipTo,
    shipToDefault: shipTo,
    requestClass: 'CCQ',
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS',
    estAnnualRevenue: 150_000,
    quoteNeededBy: '2026-12-15',
    items: [
      {
        key: '01890000-0000-7000-8000-00000000c001',
        productFamily: 'BOTTLE',
        components: ['CONTAINER'],
        resin: 'HDPE',
        neckDiameter: '38',
        neckFinishType: '400',
        pcrLevel: '0',
        colorType: 'NATURAL',
        heightMm: 180,
        widthOrDiameterMm: 65,
        depthMm: 65,
        gramWeightG: 24,
        packagingType: 'BULK',
        estAnnualVolume: 750_000,
        productNeededBy: '2027-03-01',
        containerSize: '16 oz',
        standardDescription: '16 oz Bottle, HDPE',
        drawingStatus: 'HAVE_DRAWING',
      },
    ],
  };
}

/** A complete draft the assistant started for the KAM. */
async function agentDraft(): Promise<IntakeDraft> {
  const res = await agent('POST', '/api/v1/quotes/drafts', { data: await prefill(nextFree()) });
  expect(res.statusCode, res.body).toBe(201);
  return IntakeDraft.parse(res.json());
}
const ok = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBe(200);
  return IntakeDraft.parse(res.json());
};

const rows = (draftId: string) =>
  db.db
    .select()
    .from(schema.intakeFieldSource)
    .where(eq(schema.intakeFieldSource.draftId, draftId))
    .orderBy(
      asc(schema.intakeFieldSource.filledAt),
      asc(schema.intakeFieldSource.fieldKey),
      asc(schema.intakeFieldSource.id),
    );
const sourceAudits = (draftId: string) =>
  db.db
    .select()
    .from(schema.auditEvent)
    .where(
      and(eq(schema.auditEvent.entity, 'quote_draft'), eq(schema.auditEvent.entityId, draftId)),
    )
    .orderBy(asc(schema.auditEvent.at), asc(schema.auditEvent.id));

const MARKET_SOURCE = {
  fieldKey: 'market',
  kind: 'email',
  note: 'RFQ email from the customer, 3 Nov',
};

beforeAll(async () => {
  const fresh = await freshSfDatabase('mcp04');
  db = fresh.client;
  filesRoot = await mkdtemp(join(tmpdir(), 'ccq-mcp04-'));
  app = await buildApp(
    testConfig({
      DATABASE_URL: fresh.url,
      RATE_LIMIT_MAX: '100000',
      FILESTORE_LOCAL_DIR: join(filesRoot, 'local'),
    }),
    { db, now: () => clock },
  );
  await app.ready();
  const opps = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = opps.map((r) => r.id);
  expect(free.length).toBeGreaterThanOrEqual(8);
}, 120_000);
afterAll(async () => {
  await app?.close();
  await db?.close();
  if (filesRoot) await rm(filesRoot, { recursive: true, force: true });
});

const PDF = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj << >> endobj\n%%EOF\n', 'latin1');
/** A bottle drawing uploaded to the draft (the quote's drawing: no item), from the web app or the assistant. */
function uploadDrawing(client: 'web' | 'agent', draftId: string) {
  const boundary = `----ccq${Math.random().toString(16).slice(2)}`;
  const fields = { kind: 'bottle_drawing', size: String(PDF.length) };
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`),
    );
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="drawing.pdf"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    PDF,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return app.inject({
    method: 'POST',
    url: `${draftUrl(draftId)}/attachments`,
    headers: {
      [DEV_USER_HEADER]: KAM(),
      ...(client === 'agent' ? { [DEV_CLIENT_HEADER]: 'mcp-local' } : {}),
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    payload: Buffer.concat(parts),
  });
}

describe('an assistant’s save stores its sources', () => {
  it('a request field and an item field, returned on the draft and audited', async () => {
    const draft = await agentDraft();
    const item = draft.data.items![0]!;
    const saved = ok(
      await agent('PATCH', draftUrl(draft.id), {
        data: {
          market: 'BEVERAGE',
          subMarket: 'BEV_NON_ALCOHOLIC',
          items: [{ ...item, resin: 'PET', resinGrade: 'Grade 7' }],
        },
        sources: [
          MARKET_SOURCE,
          { fieldKey: 'resin', itemKey: item.key, kind: 'drawing', note: 'Drawing rev B, note 4' },
        ],
      }),
    );
    expect(saved.sources.map((s) => [s.fieldKey, s.itemKey, s.kind, s.note, s.clientApp])).toEqual([
      ['market', null, 'email', 'RFQ email from the customer, 3 Nov', 'mcp-local'],
      ['resin', item.key, 'drawing', 'Drawing rev B, note 4', 'mcp-local'],
    ]);
    const kam = await userIdOf('KAM');
    const stored = await rows(draft.id);
    expect(stored).toHaveLength(2);
    for (const r of stored) {
      expect(r).toMatchObject({
        draftId: draft.id,
        quoteId: null,
        clientApp: 'mcp-local',
        filledBy: kam.id,
        clearedAt: null,
      });
    }
    // The GET the wizard resumes from returns them too.
    const read = IntakeDraft.parse((await web('GET', draftUrl(draft.id))).json());
    expect(read.sources.map((s) => s.fieldKey)).toEqual(['market', 'resin']);
    // One audit row on the draft, from the assistant, naming both.
    const audits = (await sourceAudits(draft.id)).filter(
      (a) => (a.after as { event?: string } | null)?.event === 'quote_draft.field_sources',
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorId: kam.id, clientApp: 'mcp-local', action: 'update' });
    expect(
      (
        audits[0]!.after as { fieldSources: { added: { fieldKey: string }[] } }
      ).fieldSources.added.map((a) => a.fieldKey),
    ).toEqual(['market', 'resin']);
  });

  it('a web save with sources is 422 and saves nothing', async () => {
    const draft = await agentDraft();
    const res = await web('PATCH', draftUrl(draft.id), {
      data: { market: 'BEVERAGE', subMarket: 'BEV_NON_ALCOHOLIC' },
      sources: [MARKET_SOURCE],
    });
    expect(res.statusCode, res.body).toBe(422);
    expect(problemCode(res)).toBe('sources_assistant_only');
    expect(res.json<{ detail: string }>().detail).toMatch(/Only an assistant/);
    expect(await rows(draft.id)).toEqual([]);
    const read = IntakeDraft.parse((await web('GET', draftUrl(draft.id))).json());
    expect(read.data.market).toBe('FOOD');
  });

  it('refuses a source on an unknown answer, an answer the save does not set, a missing item, an unknown kind', async () => {
    const draft = await agentDraft();
    const item = draft.data.items![0]!;
    const cases: [unknown[], Record<string, unknown>, string][] = [
      [[{ ...MARKET_SOURCE, fieldKey: 'price' }], { market: 'BEVERAGE' }, '/sources/0/fieldKey'],
      [[MARKET_SOURCE], { description: 'From the RFQ' }, '/sources/0/fieldKey'],
      [[{ ...MARKET_SOURCE, kind: 'rumour' }], { market: 'BEVERAGE' }, '/sources/0/kind'],
      [
        [{ fieldKey: 'resin', kind: 'email', note: 'RFQ' }],
        { items: [{ ...item, resin: 'PET' }] },
        '/sources/0/itemKey',
      ],
      [
        [
          {
            fieldKey: 'resin',
            itemKey: '01890000-0000-7000-8000-00000000ffff',
            kind: 'email',
            note: 'RFQ',
          },
        ],
        { items: [{ ...item, resin: 'PET' }] },
        '/sources/0/itemKey',
      ],
      [
        [{ ...MARKET_SOURCE, itemKey: item.key }],
        { market: 'BEVERAGE', subMarket: 'BEV_NON_ALCOHOLIC' },
        '/sources/0/itemKey',
      ],
      [
        [MARKET_SOURCE, { ...MARKET_SOURCE, note: 'again' }],
        { market: 'BEVERAGE', subMarket: 'BEV_NON_ALCOHOLIC' },
        '/sources/1/fieldKey',
      ],
    ];
    for (const [sources, data, path] of cases) {
      const res = await agent('PATCH', draftUrl(draft.id), { data, sources });
      expect(res.statusCode, res.body).toBe(422);
      expect(problemCode(res)).toBe('invalid_source');
      expect(res.json<{ errors: { path: string }[] }>().errors.map((e) => e.path)).toEqual([path]);
    }
    expect(await rows(draft.id)).toEqual([]);
    // A blank or long note is refused by the contract (400).
    for (const note of ['  ', 'x'.repeat(201)]) {
      const res = await agent('PATCH', draftUrl(draft.id), {
        data: { market: 'BEVERAGE', subMarket: 'BEV_NON_ALCOHOLIC' },
        sources: [{ ...MARKET_SOURCE, note }],
      });
      expect(res.statusCode, res.body).toBe(400);
    }
  });
});

describe('a changed value loses its source; an unchanged one keeps it', () => {
  let draft: IntakeDraft;
  let itemKey: string;

  beforeAll(async () => {
    draft = await agentDraft();
    itemKey = draft.data.items![0]!.key;
    draft = ok(
      await agent('PATCH', draftUrl(draft.id), {
        data: {
          market: 'BEVERAGE',
          subMarket: 'BEV_NON_ALCOHOLIC',
          description: 'Two bottles for the spring range',
          items: [{ ...draft.data.items![0]!, resin: 'PET' }],
        },
        sources: [
          MARKET_SOURCE,
          { fieldKey: 'description', kind: 'email', note: 'RFQ email, first paragraph' },
          { fieldKey: 'resin', itemKey, kind: 'drawing', note: 'Drawing rev B' },
        ],
      }),
    );
    expect(draft.sources).toHaveLength(3);
  });

  it('the wizard’s autosave resending every value unchanged clears nothing', async () => {
    const saved = ok(
      await web('PATCH', draftUrl(draft.id), {
        data: draft.data,
        step: 3,
        expectedUpdatedAt: draft.updatedAt,
      }),
    );
    expect(saved.sources.map((s) => s.fieldKey)).toEqual(['description', 'market', 'resin']);
    // Surrounding spaces and an empty list read as the same answer.
    const spaced = ok(
      await web('PATCH', draftUrl(draft.id), {
        data: { description: `  ${draft.data.description}  ` },
      }),
    );
    expect(spaced.sources).toHaveLength(3);
    draft = spaced;
  });

  it('a person’s real change clears that answer’s source only (edited, by the KAM)', async () => {
    const kam = await userIdOf('KAM');
    const saved = ok(
      await web('PATCH', draftUrl(draft.id), {
        data: { ...draft.data, description: 'Two bottles, one jar' },
      }),
    );
    expect(saved.sources.map((s) => s.fieldKey)).toEqual(['market', 'resin']);
    const cleared = (await rows(draft.id)).find((r) => r.fieldKey === 'description')!;
    expect(cleared).toMatchObject({ clearedBy: kam.id, clearedReason: 'edited' });
    expect(cleared.clearedAt).not.toBeNull();
    draft = saved;
  });

  it('an assistant setting it again without a source clears it (replaced)', async () => {
    const saved = ok(
      await agent('PATCH', draftUrl(draft.id), {
        data: { market: 'FOOD', subMarket: 'FOOD_SNACKS' },
      }),
    );
    expect(saved.sources.map((s) => s.fieldKey)).toEqual(['resin']);
    const market = (await rows(draft.id)).filter((r) => r.fieldKey === 'market');
    expect(market.map((r) => r.clearedReason)).toEqual(['replaced']);
    draft = saved;
  });

  it('an assistant giving a new source replaces the open one, even for the same value', async () => {
    const item = draft.data.items![0]!;
    const saved = ok(
      await agent('PATCH', draftUrl(draft.id), {
        data: { items: [item] },
        sources: [{ fieldKey: 'resin', itemKey, kind: 'bid_file', note: 'Bid file, line 12' }],
      }),
    );
    expect(saved.sources.map((s) => [s.fieldKey, s.kind])).toEqual([['resin', 'bid_file']]);
    expect(
      (await rows(draft.id))
        .filter((r) => r.fieldKey === 'resin')
        .map((r) => r.clearedReason ?? 'open')
        .sort(),
    ).toEqual(['open', 'replaced']);
    draft = saved;
  });

  it('removing the item clears its sources', async () => {
    const second = { ...draft.data.items![0]!, key: '01890000-0000-7000-8000-00000000c002' };
    const added = ok(
      await web('PATCH', draftUrl(draft.id), { data: { items: [draft.data.items![0]!, second] } }),
    );
    expect(added.sources).toHaveLength(1);
    const removed = ok(await web('PATCH', draftUrl(draft.id), { data: { items: [second] } }));
    expect(removed.sources).toEqual([]);
    expect(
      (await rows(draft.id)).filter((r) => r.clearedAt === null).map((r) => r.fieldKey),
    ).toEqual([]);
  });
});

describe('a drawing upload that moves the drawing status on', () => {
  it('clears the status’s source: edited by a person’s upload, replaced by an assistant’s; audited', async () => {
    const kam = await userIdOf('KAM');
    for (const [client, reason] of [
      ['web', 'edited'],
      ['agent', 'replaced'],
    ] as const) {
      const draft = await agentDraft();
      const item = draft.data.items![0]!;
      ok(
        await agent('PATCH', draftUrl(draft.id), {
          data: {
            market: 'BEVERAGE',
            subMarket: 'BEV_NON_ALCOHOLIC',
            items: [{ ...item, drawingStatus: 'COMING' }],
          },
          sources: [
            MARKET_SOURCE,
            {
              fieldKey: 'drawing_status',
              itemKey: item.key,
              kind: 'email',
              note: 'The customer says the drawing follows',
            },
          ],
        }),
      );
      const up = await uploadDrawing(client, draft.id);
      expect(up.statusCode, up.body).toBe(201);
      const after = IntakeDraft.parse((await web('GET', draftUrl(draft.id))).json());
      expect(after.data.items![0]!.drawingStatus).toBe('HAVE_DRAWING');
      // The status moved on, so its mark goes; the market's stays.
      expect(
        after.sources.map((s) => s.fieldKey),
        client,
      ).toEqual(['market']);
      const status = (await rows(draft.id)).find((r) => r.fieldKey === 'drawing_status')!;
      expect(status, client).toMatchObject({ clearedReason: reason, clearedBy: kam.id });
      const audits = await sourceAudits(draft.id);
      const cleared = audits.flatMap(
        (a) =>
          (a.after as { fieldSources?: { cleared?: { id: string; reason: string }[] } } | null)
            ?.fieldSources?.cleared ?? [],
      );
      expect(cleared, client).toEqual([expect.objectContaining({ id: status.id, reason })]);
    }
  });
});

describe('submit', () => {
  it('moves the open sources to the quote with the items mapped; cleared ones stay with the draft', async () => {
    const draft = await agentDraft();
    const item = draft.data.items![0]!;
    ok(
      await agent('PATCH', draftUrl(draft.id), {
        data: {
          market: 'BEVERAGE',
          subMarket: 'BEV_NON_ALCOHOLIC',
          description: 'From the RFQ',
          items: [{ ...item, gramWeightG: 26 }],
        },
        sources: [
          MARKET_SOURCE,
          { fieldKey: 'description', kind: 'email', note: 'RFQ email' },
          {
            fieldKey: 'dimensions',
            itemKey: item.key,
            kind: 'drawing',
            note: 'Drawing, title block',
          },
        ],
      }),
    );
    // The KAM fixes the description by hand before submitting.
    ok(await web('PATCH', draftUrl(draft.id), { data: { description: 'Typed by the KAM' } }));
    const res = await web('POST', `${draftUrl(draft.id)}/submit`);
    expect(res.statusCode, res.body).toBe(201);
    const quote = SubmitIntakeResponse.parse(res.json());
    const [quoteItem] = await db.db
      .select({ id: schema.quoteItem.id })
      .from(schema.quoteItem)
      .where(eq(schema.quoteItem.quoteId, quote.quoteId));
    const stored = await rows(draft.id);
    expect(
      stored.map((r) => [r.fieldKey, r.quoteId, r.itemKey, r.clearedReason, r.draftId]),
    ).toEqual([
      ['description', null, null, 'edited', draft.id],
      ['dimensions', quote.quoteId, quoteItem!.id, null, draft.id],
      ['market', quote.quoteId, null, null, draft.id],
    ]);
    const moved = (await sourceAudits(draft.id)).filter((a) => a.quoteId === quote.quoteId);
    expect(moved).toHaveLength(1);
    expect(
      (
        moved[0]!.after as { fieldSources: { moved: { fieldKey: string }[] } }
      ).fieldSources.moved.map((m) => m.fieldKey),
    ).toEqual(['dimensions', 'market']);
  });

  it('a rework’s resubmit clears the quote’s earlier source on an answer the KAM changed', async () => {
    const draft = await agentDraft();
    ok(
      await agent('PATCH', draftUrl(draft.id), {
        data: { market: 'BEVERAGE', subMarket: 'BEV_NON_ALCOHOLIC', description: 'From the RFQ' },
        sources: [MARKET_SOURCE, { fieldKey: 'description', kind: 'email', note: 'RFQ email' }],
      }),
    );
    const sub = await web('POST', `${draftUrl(draft.id)}/submit`);
    expect(sub.statusCode, sub.body).toBe(201);
    const quote = SubmitIntakeResponse.parse(sub.json());
    const back = await asRole(app, 'SalesLeader').post(
      `/api/v1/quotes/${quote.quoteNumber}/gates/G1/decisions`,
      { outcomeKey: 'rework', reasonCode: 'missing_information', note: 'Check the description' },
    );
    expect(back.statusCode, back.body).toBe(201);
    const rework = ok(await web('POST', `/api/v1/quotes/${quote.quoteNumber}/rework`));
    ok(
      await web('PATCH', draftUrl(rework.id), {
        data: { ...rework.data, description: 'Corrected by the KAM' },
      }),
    );
    const again = await web('POST', `${draftUrl(rework.id)}/submit`);
    expect(again.statusCode, again.body).toBe(201);
    const onQuote = await db.db
      .select()
      .from(schema.intakeFieldSource)
      .where(eq(schema.intakeFieldSource.quoteId, quote.quoteId))
      .orderBy(asc(schema.intakeFieldSource.fieldKey));
    expect(onQuote.map((r) => [r.fieldKey, r.clearedReason])).toEqual([
      ['description', 'edited'],
      ['market', null],
    ]);
  });
});

describe('discarding an assistant-filled draft', () => {
  it('works (204), and its sources stay, cleared and orphaned, for Admin only', async () => {
    const draft = await agentDraft();
    ok(
      await agent('PATCH', draftUrl(draft.id), {
        data: { market: 'BEVERAGE', subMarket: 'BEV_NON_ALCOHOLIC' },
        sources: [MARKET_SOURCE],
      }),
    );
    const [row] = await rows(draft.id);
    // An assistant may not discard (MCP-01's allow-list); the KAM may.
    const refused = await agent('DELETE', draftUrl(draft.id));
    expect(refused.statusCode, refused.body).toBe(403);
    const res = await web('DELETE', draftUrl(draft.id));
    expect(res.statusCode, res.body).toBe(204);

    const kam = await userIdOf('KAM');
    const [after] = await db.db
      .select()
      .from(schema.intakeFieldSource)
      .where(eq(schema.intakeFieldSource.id, row!.id));
    expect(after).toMatchObject({
      draftId: null,
      quoteId: null,
      clearedReason: 'discarded',
      clearedBy: kam.id,
    });
    // The discard's audit row names the cleared source.
    const [discard] = (await sourceAudits(draft.id)).filter(
      (a) => (a.after as { deleted?: boolean } | null)?.deleted === true,
    );
    expect(
      (discard!.after as { fieldSources: { cleared: { id: string; reason: string }[] } })
        .fieldSources.cleared,
    ).toEqual([expect.objectContaining({ id: row!.id, reason: 'discarded' })]);

    const sees = async (role: Role) => {
      const me = await userIdOf(role);
      return withRequestContext(
        db.db,
        { userId: me.id, roles: me.roles, scope: { type: 'all' } },
        async (tx) =>
          (
            await tx
              .select({ id: schema.intakeFieldSource.id })
              .from(schema.intakeFieldSource)
              .where(eq(schema.intakeFieldSource.id, row!.id))
          ).length,
      );
    };
    expect(await sees('Admin')).toBe(1);
    for (const role of ['KAM', 'SalesLeader', 'Leadership', 'EngLead'] as const) {
      expect(await sees(role), role).toBe(0);
    }
  });
});

describe('who may call the route is unchanged', () => {
  it('Admin reads a KAM’s draft with its sources, and still may not change it', async () => {
    const draft = await agentDraft();
    ok(
      await agent('PATCH', draftUrl(draft.id), {
        data: { market: 'BEVERAGE', subMarket: 'BEV_NON_ALCOHOLIC' },
        sources: [MARKET_SOURCE],
      }),
    );
    const read = await asRole(app, 'Admin').get(draftUrl(draft.id));
    expect(read.statusCode, read.body).toBe(200);
    expect(IntakeDraft.parse(read.json()).sources.map((s) => s.fieldKey)).toEqual(['market']);
    const write = await asRole(app, 'Admin').patch(draftUrl(draft.id), {
      data: { market: 'FOOD' },
    });
    expect(write.statusCode, write.body).toBe(403);
  });

  it('a role without quote.create cannot save a draft, from the web app or an assistant', async () => {
    const draft = await agentDraft();
    for (const client of ['web', 'agent'] as const) {
      const res = await app.inject({
        method: 'PATCH',
        url: draftUrl(draft.id),
        headers: {
          [DEV_USER_HEADER]: personaFor('Leadership'),
          ...(client === 'agent' ? { [DEV_CLIENT_HEADER]: 'mcp-local' } : {}),
        },
        payload: { data: { market: 'FOOD' }, sources: [MARKET_SOURCE] },
      });
      expect(res.statusCode, `${client}: ${res.body}`).toBe(403);
    }
    expect(await rows(draft.id)).toEqual([]);
  });
});
