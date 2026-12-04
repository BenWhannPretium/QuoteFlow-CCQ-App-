import {
  FieldFlagsResponse,
  GateDecisionResponse,
  IntakeDraft,
  QuoteDetail,
  SfOpportunityDetail,
  SubmitIntakeResponse,
  type IntakeDraftData,
} from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { PERMISSION_MATRIX, ROLES, type Role } from '@ccq/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-38 (N1203-10; provisional, switched off in the seed): flag a field.
 *
 * - Off (the seed): the read says only `enabled: false`; every write is refused (409, or 403 for a role
 *   without quote.flagField); the rework carries no `flags`.
 * - On: only the person who may send the quote back to the KAM now flags (allowed and denied for every
 *   role, at G1 and at G2); the note and field rules; edit and clear by the flagger; every change audited.
 * - The send-back attaches the open flags in the decision's transaction; the rework lists them; the KAM's
 *   resubmit clears the attached ones (by the system), and only those; a decision that moves the quote
 *   on clears them too, whatever the switch says.
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = new Date('2026-12-03T15:00:00Z');

let free: string[] = [];
const nextFree = () => {
  const id = free.shift();
  if (!id) throw new Error('test ran out of free opportunities');
  return id;
};
const kam = () => asRole(app, 'KAM');
const leader = () => asRole(app, 'SalesLeader');

async function prefill(sfOpportunityId: string): Promise<IntakeDraftData> {
  const res = await kam().get(`/api/v1/salesforce/opportunities/${sfOpportunityId}`);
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
    productFamily: 'BOTTLE',
    components: ['CONTAINER'],
    market: 'FOOD',
    subMarket: 'FOOD_SNACKS',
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
    estAnnualRevenue: 150_000,
    quoteNeededBy: '2026-12-15',
    productNeededBy: '2027-03-01',
    containerSize: '16 oz',
    standardDescription: '16 oz Bottle, HDPE',
    drawingStatus: 'HAVE_DRAWING',
  };
}

/** A KAM-submitted quote waiting for G1. */
async function submitted(): Promise<SubmitIntakeResponse> {
  const created = await kam().post('/api/v1/quotes/drafts', { data: await prefill(nextFree()) });
  expect(created.statusCode, created.body).toBe(201);
  const draft = IntakeDraft.parse(created.json());
  const res = await kam().post(`/api/v1/quotes/drafts/${draft.id}/submit`);
  expect(res.statusCode, res.body).toBe(201);
  return SubmitIntakeResponse.parse(res.json());
}

const setSetting = (key: string, value: unknown) =>
  db.db.execute(
    sql`update app_setting set value = ${JSON.stringify(value)}::jsonb where key = ${key}`,
  );
const flagsUrl = (quoteNumber: string) => `/api/v1/quotes/${quoteNumber}/field-flags`;
const view = async (quoteNumber: string, role: Role = 'SalesLeader') => {
  const res = await asRole(app, role).get(flagsUrl(quoteNumber));
  expect(res.statusCode, res.body).toBe(200);
  return FieldFlagsResponse.parse(res.json());
};
/** Whether `role` may flag: false too for a role that cannot read the quote at all (404). */
const canFlagAs = async (quoteNumber: string, role: Role) => {
  const res = await asRole(app, role).get(flagsUrl(quoteNumber));
  if (res.statusCode === 404) return false;
  expect(res.statusCode, res.body).toBe(200);
  const v = FieldFlagsResponse.parse(res.json());
  expect(v.enabled).toBe(true);
  return v.canFlag;
};
const flag = (quoteNumber: string, body: Record<string, unknown>, role: Role = 'SalesLeader') =>
  asRole(app, role).post(flagsUrl(quoteNumber), body);
const decide = (quoteNumber: string, gateKey: string, body: Record<string, unknown>, role: Role) =>
  asRole(app, role).post(`/api/v1/quotes/${quoteNumber}/gates/${gateKey}/decisions`, body);
const problemCode = (res: { json: () => unknown }) => (res.json() as { code?: string }).code;
const errorPaths = (res: { json: () => unknown }) =>
  ((res.json() as { errors?: { path: string }[] }).errors ?? []).map((e) => e.path);

async function detail(quoteNumber: string, role: Role = 'SalesLeader') {
  const res = await asRole(app, role).get(`/api/v1/quotes/${quoteNumber}`);
  expect(res.statusCode, res.body).toBe(200);
  return QuoteDetail.parse(res.json());
}
const flagRows = (quoteId: string) =>
  db.db
    .select()
    .from(schema.quoteFieldFlag)
    .where(eq(schema.quoteFieldFlag.quoteId, quoteId))
    .orderBy(asc(schema.quoteFieldFlag.flaggedAt), asc(schema.quoteFieldFlag.id));
const flagAudits = (quoteId: string) =>
  db.db
    .select()
    .from(schema.auditEvent)
    .where(
      and(eq(schema.auditEvent.quoteId, quoteId), eq(schema.auditEvent.entity, 'quote_field_flag')),
    )
    .orderBy(asc(schema.auditEvent.at), asc(schema.auditEvent.id));
const firstItemId = async (quoteId: string) => {
  const [item] = await db.db
    .select({ id: schema.quoteItem.id })
    .from(schema.quoteItem)
    .where(eq(schema.quoteItem.quoteId, quoteId))
    .orderBy(asc(schema.quoteItem.itemNo));
  return item!.id;
};
const REWORK_G1 = {
  outcomeKey: 'rework',
  reasonCode: 'missing_information',
  note: 'Please fix the flagged answers',
};

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb38');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url }), { db, now: () => clock });
  await app.ready();
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
  expect(free.length).toBeGreaterThanOrEqual(6);
}, 120_000);
afterAll(async () => {
  await app.close();
});

describe('switched off (the seed)', () => {
  let q: SubmitIntakeResponse;

  it('the read says only that it is off; every write is refused', async () => {
    q = await submitted();
    expect(await view(q.quoteNumber)).toEqual({
      enabled: false,
      canFlag: false,
      noteMaxLength: 200,
      flags: [],
    });
    for (const role of ROLES) {
      const res = await flag(q.quoteNumber, { fieldKey: 'market', note: 'Check it' }, role);
      // A role without quote.flagField is refused at the route; a gate decider by the switch.
      const holds = role in PERMISSION_MATRIX['quote.flagField'];
      expect(res.statusCode, `${role}: ${res.body}`).toBe(holds ? 409 : 403);
      if (holds) expect(problemCode(res)).toBe('field-flags-off');
    }
    expect(await flagRows(q.quoteId)).toEqual([]);
  });

  it('a send-back carries no flags', async () => {
    const res = await decide(q.quoteNumber, 'G1', REWORK_G1, 'SalesLeader');
    expect(res.statusCode, res.body).toBe(201);
    const body = GateDecisionResponse.parse(res.json());
    expect(body.quote.rework).not.toBeNull();
    expect(body.quote.rework).not.toHaveProperty('flags');
    const draft = IntakeDraft.parse(
      (await kam().post(`/api/v1/quotes/${q.quoteNumber}/rework`)).json(),
    );
    expect(draft.rework).not.toHaveProperty('flags');
  });
});

describe('switched on', () => {
  let q: SubmitIntakeResponse;
  let itemId: string;

  beforeAll(async () => {
    await setSetting('field_flags_enabled', true);
  });
  afterAll(async () => {
    await setSetting('field_flags_enabled', false);
  });

  it('at G1 only the sales leader may flag (allowed and denied for every role)', async () => {
    q = await submitted();
    itemId = await firstItemId(q.quoteId);
    for (const role of ROLES) {
      expect(await canFlagAs(q.quoteNumber, role), role).toBe(role === 'SalesLeader');
      if (role === 'SalesLeader') continue;
      const res = await flag(q.quoteNumber, { fieldKey: 'market', note: 'Check it' }, role);
      // Refused at the route (no quote.flagField), on the quote (403), or the quote is out of scope (404).
      expect([403, 404], `${role}: ${res.body}`).toContain(res.statusCode);
    }
    const res = await flag(q.quoteNumber, {
      fieldKey: 'market',
      note: 'Is it Food or Beverage?',
    });
    expect(res.statusCode, res.body).toBe(201);
    const out = FieldFlagsResponse.parse(res.json());
    expect(out.flags).toMatchObject([
      { fieldKey: 'market', itemKey: null, note: 'Is it Food or Beverage?', mine: true },
    ]);
    // Everyone who reads the quote sees the open flag; only the flagger may change it.
    expect((await view(q.quoteNumber, 'KAM')).flags).toMatchObject([
      { fieldKey: 'market', mine: false },
    ]);
  });

  it('checks the field, the item and the note', async () => {
    const bad = async (body: Record<string, unknown>, status: number) => {
      const res = await flag(q.quoteNumber, body);
      expect(res.statusCode, res.body).toBe(status);
      return res;
    };
    expect(errorPaths(await bad({ fieldKey: 'customer', note: 'n' }, 422))).toEqual(['/fieldKey']);
    expect(errorPaths(await bad({ fieldKey: 'resin', note: 'n' }, 422))).toEqual(['/itemKey']);
    expect(
      errorPaths(
        await bad(
          { fieldKey: 'resin', itemKey: '019a0000-0000-7000-8000-0000000000ff', note: 'n' },
          422,
        ),
      ),
    ).toEqual(['/itemKey']);
    expect(
      errorPaths(await bad({ fieldKey: 'pcr_level', itemKey: itemId, note: '  ' }, 422)),
    ).toEqual(['/note']);
    expect(
      errorPaths(await bad({ fieldKey: 'pcr_level', itemKey: itemId, note: 'x'.repeat(201) }, 422)),
    ).toEqual(['/note']);
    // The limit is the setting's.
    await setSetting('field_flag_note_max_length', 40);
    expect(
      errorPaths(await bad({ fieldKey: 'pcr_level', itemKey: itemId, note: 'x'.repeat(41) }, 422)),
    ).toEqual(['/note']);
    expect((await view(q.quoteNumber)).noteMaxLength).toBe(40);
    await setSetting('field_flag_note_max_length', 200);
    expect(problemCode(await bad({ fieldKey: 'market', note: 'Again' }, 409))).toBe(
      'already-flagged',
    );
  });

  it('the flagger edits and clears their own flag; each change is audited', async () => {
    const res = await flag(q.quoteNumber, {
      fieldKey: 'resin',
      itemKey: itemId,
      note: 'Customer-specified?',
    });
    expect(res.statusCode, res.body).toBe(201);
    const id = FieldFlagsResponse.parse(res.json()).flags.find((f) => f.fieldKey === 'resin')!.id;
    const edited = await leader().patch(`${flagsUrl(q.quoteNumber)}/${id}`, {
      note: 'Is the resin customer-specified?',
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(FieldFlagsResponse.parse(edited.json()).flags.find((f) => f.id === id)!.note).toBe(
      'Is the resin customer-specified?',
    );
    const cleared = await leader().delete(`${flagsUrl(q.quoteNumber)}/${id}`);
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect(FieldFlagsResponse.parse(cleared.json()).flags.map((f) => f.id)).not.toContain(id);
    // Cleared, not deleted; a second clear is refused.
    const [row] = (await flagRows(q.quoteId)).filter((r) => r.id === id);
    expect(row).toMatchObject({ clearedAt: clock, note: 'Is the resin customer-specified?' });
    expect(row!.clearedBy).toBe(row!.flaggedBy);
    expect((await leader().delete(`${flagsUrl(q.quoteNumber)}/${id}`)).statusCode).toBe(409);
    // Not the sales leader's to change any more than anyone else's: the KAM is refused at the route.
    expect((await kam().patch(`${flagsUrl(q.quoteNumber)}/${id}`, { note: 'x' })).statusCode).toBe(
      403,
    );

    const audits = (await flagAudits(q.quoteId)).filter((a) => a.entityId === id);
    expect(audits.map((a) => a.action)).toEqual(['create', 'update', 'update']);
    expect(audits[1]!.after).toMatchObject({ note: 'Is the resin customer-specified?' });
    expect(audits[2]!.after).toMatchObject({ clearedBy: row!.flaggedBy });
  });

  it('the send-back sends the open flags to the KAM, in the same transaction as the decision', async () => {
    expect(
      (
        await flag(q.quoteNumber, {
          fieldKey: 'pcr_level',
          itemKey: itemId,
          note: 'Confirm the PCR level',
        })
      ).statusCode,
    ).toBe(201);
    const res = await decide(q.quoteNumber, 'G1', REWORK_G1, 'SalesLeader');
    expect(res.statusCode, res.body).toBe(201);
    const body = GateDecisionResponse.parse(res.json());
    expect(body.quote.rework?.flags).toEqual([
      {
        fieldKey: 'market',
        itemKey: null,
        note: 'Is it Food or Beverage?',
        flaggedByName: expect.any(String) as unknown,
      },
      {
        fieldKey: 'pcr_level',
        itemKey: itemId,
        note: 'Confirm the PCR level',
        flaggedByName: expect.any(String) as unknown,
      },
    ]);
    const [decision] = await db.db
      .select()
      .from(schema.gateDecision)
      .where(eq(schema.gateDecision.quoteId, q.quoteId))
      .orderBy(asc(schema.gateDecision.decidedAt));
    const open = (await flagRows(q.quoteId)).filter((r) => !r.clearedAt);
    expect(open.map((r) => r.gateDecisionId)).toEqual([decision!.id, decision!.id]);
    // No longer open for the reviewer; nobody may flag a quote that is back with its KAM.
    expect(await view(q.quoteNumber)).toMatchObject({ canFlag: false, flags: [] });
    const attachAudits = (await flagAudits(q.quoteId)).filter(
      (a) => (a.after as { source?: string } | null)?.source === 'gate:G1/rework',
    );
    expect(attachAudits).toHaveLength(2);
    // An attached flag is the decision's record: the flagger cannot change it.
    expect((await leader().delete(`${flagsUrl(q.quoteNumber)}/${open[0]!.id}`)).statusCode).toBe(
      403,
    );
  });

  it("the KAM's rework lists them; the resubmit clears them (by the system, audited)", async () => {
    const open = await kam().post(`/api/v1/quotes/${q.quoteNumber}/rework`);
    expect(open.statusCode, open.body).toBe(200);
    const draft = IntakeDraft.parse(open.json());
    expect(draft.rework?.flags?.map((f) => f.fieldKey)).toEqual(['market', 'pcr_level']);
    expect((await detail(q.quoteNumber, 'KAM')).rework?.flags).toHaveLength(2);

    const res = await kam().post(`/api/v1/quotes/drafts/${draft.id}/submit`);
    expect(res.statusCode, res.body).toBe(201);
    const rows = await flagRows(q.quoteId);
    expect(rows.filter((r) => !r.clearedAt)).toEqual([]);
    const resubmitted = rows.filter((r) => r.gateDecisionId);
    expect(resubmitted).toHaveLength(2);
    for (const r of resubmitted) expect(r).toMatchObject({ clearedAt: clock, clearedBy: null });
    const audits = (await flagAudits(q.quoteId)).filter(
      (a) => (a.after as { source?: string } | null)?.source === 'intake:resubmit',
    );
    expect(audits).toHaveLength(2);
    expect(audits[0]!.actorRoles).toEqual(['KAM']);
    expect((await detail(q.quoteNumber)).rework).toBeNull();
  });

  it('at G2 the engineering lead flags, not the sales leader; moving the quote on clears open flags', async () => {
    const g1 = await decide(q.quoteNumber, 'G1', { outcomeKey: 'advance' }, 'SalesLeader');
    expect(g1.statusCode, g1.body).toBe(201);
    expect(GateDecisionResponse.parse(g1.json()).quote.stageKey).toBe('ENG_REVIEW');
    for (const role of ROLES) {
      expect(await canFlagAs(q.quoteNumber, role), role).toBe(role === 'EngLead');
    }
    expect(
      (await flag(q.quoteNumber, { fieldKey: 'market', note: 'n' }, 'SalesLeader')).statusCode,
    ).toBe(403);
    expect(
      (await flag(q.quoteNumber, { fieldKey: 'description', note: 'Say what it holds' }, 'EngLead'))
        .statusCode,
    ).toBe(201);

    // A new quote: flagged at G1, then advanced: the flag was for the gate it left.
    const other = await submitted();
    expect(
      (await flag(other.quoteNumber, { fieldKey: 'market', note: 'Check it' })).statusCode,
    ).toBe(201);
    const adv = await decide(other.quoteNumber, 'G1', { outcomeKey: 'advance' }, 'SalesLeader');
    expect(adv.statusCode, adv.body).toBe(201);
    const [row] = await flagRows(other.quoteId);
    expect(row).toMatchObject({ clearedAt: clock, clearedBy: null, gateDecisionId: null });
    expect((await view(other.quoteNumber, 'EngLead')).flags).toEqual([]);
  });

  it('switched off again, a sent flag is not shown and no route accepts a flag', async () => {
    const res = await decide(
      q.quoteNumber,
      'G2',
      { outcomeKey: 'rework', reasonCode: 'missing_information', note: 'See the flag' },
      'EngLead',
    );
    expect(res.statusCode, res.body).toBe(201);
    expect(GateDecisionResponse.parse(res.json()).quote.rework?.flags).toHaveLength(1);
    await setSetting('field_flags_enabled', false);
    expect((await detail(q.quoteNumber, 'KAM')).rework).not.toHaveProperty('flags');
    expect(await view(q.quoteNumber)).toMatchObject({ enabled: false, flags: [] });
    await setSetting('field_flags_enabled', true);
  });
});

/**
 * The fix-forward after FB-38: the resubmit clears only the flags a send-back carried, and a decision
 * that enters a stage clears the open flags whatever the switch says (attaching still only when on).
 */
describe('which flags a resubmit and a move clear', () => {
  beforeAll(async () => {
    await setSetting('field_flags_enabled', true);
  });
  afterAll(async () => {
    await setSetting('field_flags_enabled', false);
  });

  const rework = async (quoteNumber: string) => {
    const open = await kam().post(`/api/v1/quotes/${quoteNumber}/rework`);
    expect(open.statusCode, open.body).toBe(200);
    return IntakeDraft.parse(open.json());
  };
  const resubmit = async (quoteNumber: string) => {
    const draft = await rework(quoteNumber);
    const res = await kam().post(`/api/v1/quotes/drafts/${draft.id}/submit`);
    expect(res.statusCode, res.body).toBe(201);
  };
  const auditsFrom = async (quoteId: string, source: string) =>
    (await flagAudits(quoteId)).filter(
      (a) => (a.after as { source?: string } | null)?.source === source,
    );

  it('the resubmit clears the flags the send-back carried and leaves one it did not', async () => {
    const q = await submitted();
    const itemId = await firstItemId(q.quoteId);
    expect(
      (await flag(q.quoteNumber, { fieldKey: 'market', note: 'Is it Food or Beverage?' }))
        .statusCode,
    ).toBe(201);
    const sent = await decide(q.quoteNumber, 'G1', REWORK_G1, 'SalesLeader');
    expect(sent.statusCode, sent.body).toBe(201);
    expect(GateDecisionResponse.parse(sent.json()).quote.rework?.flags).toHaveLength(1);
    const [attached] = await flagRows(q.quoteId);
    expect(attached!.gateDecisionId).not.toBeNull();

    // A flag no send-back carried (open, unattached) while the quote is back with its KAM.
    const [loose] = await db.db
      .insert(schema.quoteFieldFlag)
      .values({
        quoteId: q.quoteId,
        fieldKey: 'resin',
        itemKey: itemId,
        note: 'Not sent with any send-back',
        flaggedBy: attached!.flaggedBy,
        flaggedAt: clock,
        createdBy: attached!.flaggedBy,
      })
      .returning();

    await resubmit(q.quoteNumber);
    const rows = await flagRows(q.quoteId);
    expect(rows.find((r) => r.id === attached!.id)).toMatchObject({
      clearedAt: clock,
      clearedBy: null,
    });
    expect(rows.find((r) => r.id === loose!.id)).toMatchObject({
      clearedAt: null,
      clearedBy: null,
      gateDecisionId: null,
    });
    const audits = await auditsFrom(q.quoteId, 'intake:resubmit');
    expect(audits.map((a) => a.entityId)).toEqual([attached!.id]);
    expect(audits[0]!.before).toMatchObject({
      clearedAt: null,
      gateDecisionId: attached!.gateDecisionId,
    });
    // Still open for the reviewer at G1.
    expect((await view(q.quoteNumber)).flags.map((f) => f.id)).toEqual([loose!.id]);
  });

  it('switched off, a decision that moves the quote on clears its open flags; switched on again, a later send-back sends none', async () => {
    const q = await submitted();
    expect((await flag(q.quoteNumber, { fieldKey: 'market', note: 'Check it' })).statusCode).toBe(
      201,
    );
    await setSetting('field_flags_enabled', false);
    try {
      const adv = await decide(q.quoteNumber, 'G1', { outcomeKey: 'advance' }, 'SalesLeader');
      expect(adv.statusCode, adv.body).toBe(201);
      expect(GateDecisionResponse.parse(adv.json()).quote.stageKey).toBe('ENG_REVIEW');
      // Nothing about flags shows while it is off.
      expect(await view(q.quoteNumber)).toEqual({
        enabled: false,
        canFlag: false,
        noteMaxLength: 200,
        flags: [],
      });
    } finally {
      await setSetting('field_flags_enabled', true);
    }
    const [row] = await flagRows(q.quoteId);
    expect(row).toMatchObject({ clearedAt: clock, clearedBy: null, gateDecisionId: null });
    const audits = await auditsFrom(q.quoteId, 'gate:G1/advance');
    expect(audits.map((a) => a.entityId)).toEqual([row!.id]);
    expect(audits[0]!.before).toMatchObject({ clearedAt: null });

    const back = await decide(
      q.quoteNumber,
      'G2',
      { outcomeKey: 'rework', reasonCode: 'missing_information', note: 'Unrelated' },
      'EngLead',
    );
    expect(back.statusCode, back.body).toBe(201);
    expect(GateDecisionResponse.parse(back.json()).quote.rework?.flags).toEqual([]);
    expect((await flagRows(q.quoteId)).filter((r) => r.gateDecisionId)).toEqual([]);
  });

  it('switched off, a send-back attaches nothing and clears the open flags; switched on again, the next send-back sends none', async () => {
    const q = await submitted();
    expect((await flag(q.quoteNumber, { fieldKey: 'market', note: 'Check it' })).statusCode).toBe(
      201,
    );
    await setSetting('field_flags_enabled', false);
    try {
      const res = await decide(q.quoteNumber, 'G1', REWORK_G1, 'SalesLeader');
      expect(res.statusCode, res.body).toBe(201);
      expect(GateDecisionResponse.parse(res.json()).quote.rework).not.toHaveProperty('flags');
      expect((await detail(q.quoteNumber, 'KAM')).rework).not.toHaveProperty('flags');
    } finally {
      await setSetting('field_flags_enabled', true);
    }
    const [row] = await flagRows(q.quoteId);
    expect(row).toMatchObject({ clearedAt: clock, clearedBy: null, gateDecisionId: null });
    expect((await auditsFrom(q.quoteId, 'gate:G1/rework')).map((a) => a.entityId)).toEqual([
      row!.id,
    ]);

    await resubmit(q.quoteNumber);
    const again = await decide(q.quoteNumber, 'G1', REWORK_G1, 'SalesLeader');
    expect(again.statusCode, again.body).toBe(201);
    expect(GateDecisionResponse.parse(again.json()).quote.rework?.flags).toEqual([]);
    expect((await flagRows(q.quoteId)).filter((r) => r.gateDecisionId)).toEqual([]);
  });
});
