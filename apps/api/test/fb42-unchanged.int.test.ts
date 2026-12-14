import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { IntakeDraft, MeResponse, SubmitIntakeResponse, SfOpportunityDetail } from '@ccq/contracts';
import type { DbClient } from '@ccq/db';
import type { Role } from '@ccq/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signOffCapacity } from './capacity-helpers';
import { prepareBom, uploadModel } from './model-helpers';
import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-42 (N1204-11; Ben, 2026-12-04): "every other role sees exactly what it did". One quote, taken
 * through Quoting to G3 with every model on file, read by a role that sees the figures (PricingLead) and
 * by the KAM: the quote, its files, its model summaries, its timeline, the Final Review summary and the
 * capacity CSV. The bodies, with ids, times and the quote number masked, must equal the baseline in
 * `fb42-unchanged.baseline.json`, which was written by running this same file on `origin/main` before
 * FB-42 (`UPDATE_FB42_BASELINE=1`). The only keys FB-42 and FB-44 add to these bodies (`ADDED_BY_FB42`, new
 * contract fields) are taken out before comparing; nothing else may differ.
 *
 * Uses only helpers that exist on `main`, so the file runs unchanged on both.
 */
const BASELINE = new URL('./fb42-unchanged.baseline.json', import.meta.url);
const ADDED_BY_FB42 = new Set([
  'modelHidden',
  'summaryVisible',
  'priceTableHidden',
  // FB-44 (N1204-27): a new contract key (why approving capacity is disabled), set aside on purpose.
  'capacityApproveBlockedReason',
  // FB-48 (N1209-02, N1209-03): the colour-added box, the like item and the item's colour label.
  'colorAdded',
  'likeItemRef',
  'colorLabel',
  // FB-49 (N1209-05): the distributor flag in the intake facts.
  'customerIsDistributor',
  // FB-50 (N1209-07): the item's PCR level as words, for Pricing's engineering summary.
  'pcrLabel',
  // FB-51 (N1209-06): the resin blend rows in the intake facts.
  'resinBlend',
  // FB-52 (N1210-02): where the Legal review is recorded, and whether the viewer may record it at hand-off.
  'stage',
  'canRecordAtHandoff',
  // FB-53 (N1210-06): where the tooling markup came from (Pricing's markup: PRICING_RECORD_ADDED below).
  'markupSource',
  // FB-55 (N1210-10): the customer contact in the intake facts.
  'customerContactName',
  // FB-58 (N1210-21): the answers that raise a flag ([] while switched off).
  'flaggedAnswers',
  // FB-62 (N1210-25): the "nothing has changed" re-quote, in the quote's re-quote links.
  'unchanged',
  'unchangedAvailable',
  // FB-54 (N1210-05): the floor and target price check on the model summaries (null while switched off),
  // and whether Final Review shows it (false while switched off).
  'priceCheck',
  'priceCheckEnabled',
]);
/** FB-53 (N1210-06): Pricing's tooling markup, new on the pricing record only (Engineering's is not new). */
const PRICING_RECORD_ADDED = new Set(['toolingMarkupPct']);
/** FB-48 (N1209-01, N1209-03): two product facts added to the Engineering tab, set aside likewise. */
const FACTS_ADDED_BY_FB48 = new Set(['color_added', 'like_item']);
const ROLES_READ: Role[] = ['PricingLead', 'KAM'];

let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let clock = new Date('2026-11-09T15:00:00Z');
const HOUR = 3_600_000;
const tick = (ms = HOUR) => {
  clock = new Date(clock.getTime() + ms);
};
let free: string[] = [];
const as = (role: Role) => asRole(app, role);
const ok = (res: { statusCode: number; body: string }, status = 201) =>
  expect(res.statusCode, res.body).toBe(status);
const userId = async (role: Role) =>
  MeResponse.parse((await as(role).get('/api/v1/me')).json()).user.id;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;
const QN = /CCQ-\d{4}-\d{5}/g;
/**
 * Ids, times and quote numbers masked; the keys FB-42 adds dropped. Also masked, as noise of the test
 * machine and not of the code: a file's stored name (the local file store numbers a repeated name) and
 * the order of timeline events written in the same instant (the G3 decision and its stage change).
 */
function normalize(body: unknown): unknown {
  const masked = JSON.parse(
    JSON.stringify(body).replace(UUID, '<uuid>').replace(ISO, '<time>').replace(QN, '<quote>'),
  ) as unknown;
  const drop = (v: unknown): unknown =>
    Array.isArray(v)
      ? v
          .filter(
            (e) =>
              !(
                e &&
                typeof e === 'object' &&
                FACTS_ADDED_BY_FB48.has((e as { key?: string }).key ?? '')
              ),
          )
          .map(drop)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([k]) => !ADDED_BY_FB42.has(k))
              .map(([k, c]) => [
                k,
                k === 'storedName'
                  ? '<stored>'
                  : k === 'pricingRecord' && c && typeof c === 'object'
                    ? drop(
                        Object.fromEntries(
                          Object.entries(c as Record<string, unknown>).filter(
                            ([p]) => !PRICING_RECORD_ADDED.has(p),
                          ),
                        ),
                      )
                    : drop(c),
              ]),
          )
        : v;
  return drop(masked);
}

async function prefill(sfOpportunityId: string) {
  const sf = SfOpportunityDetail.parse(
    (await as('KAM').get(`/api/v1/salesforce/opportunities/${sfOpportunityId}`)).json(),
  );
  const shipTo = {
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
      status: 'existing' as const,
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
    // FB-48 retired Natural; the beforeAll reactivates it (as an Admin can) so the baseline stands.
    colorAdded: true,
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

/** Into Quoting with capital needed ($250,000), then costing, payback, price table and G3. */
async function throughG3(): Promise<string> {
  const id = free.shift()!;
  const res = await as('KAM').post('/api/v1/quotes/drafts', { data: await prefill(id) });
  ok(res);
  const sub = await as('KAM').post(
    `/api/v1/quotes/drafts/${IntakeDraft.parse(res.json()).id}/submit`,
  );
  ok(sub);
  const { quoteNumber: qn } = SubmitIntakeResponse.parse(sub.json());
  const decide = (gate: string, body: Record<string, unknown>, role: Role) =>
    as(role).post(`/api/v1/quotes/${qn}/gates/${gate}/decisions`, body);
  ok(await decide('G1', { outcomeKey: 'advance' }, 'SalesLeader'));
  ok(
    await as('EngLead').put(`/api/v1/quotes/${qn}/eng-review`, {
      processType: 'EBM',
      machineType: 'EBM',
      plantCode: 'AURORA',
      cavitation: 8,
      cycleTimeS: 14.5,
      costLines: [{ lineKey: 'unit_mold', amountUsd: 250_000 }],
    }),
    200,
  );
  ok(
    await as('EngLead').put(`/api/v1/quotes/${qn}/capacity-evidence`, {
      rows: [
        {
          site: 'AURORA',
          assumedEffectivenessPct: 70,
          cycleTimeS: 14.5,
          utilizationBeforePct: 62,
          analysisDate: '2026-10-26',
          analystId: await userId('Engineer'),
        },
      ],
    }),
    200,
  );
  await signOffCapacity(app, qn);
  await prepareBom(app, qn);
  ok(await decide('G2', { outcomeKey: 'proceed' }, 'EngLead'));
  tick();
  ok(await uploadModel(app, qn, 'cost_model', 'Pricing'));
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/pricing-record`, {
      approvedBy: await userId('Pricing'),
      approvedAt: new Date(clock.getTime() - HOUR).toISOString(),
      costingCompleted: true,
    }),
    200,
  );
  ok(
    await as('Pricing').put(`/api/v1/quotes/${qn}/capital-readiness`, {
      capitalReadiness: 'pre_approved',
    }),
    200,
  );
  ok(await as('PricingLead').post(`/api/v1/quotes/${qn}/quoting/payback-request`, {}), 200);
  tick();
  ok(await uploadModel(app, qn, 'roi_model', 'Finance', 'Payback (synthetic).xlsx'));
  ok(await uploadModel(app, qn, 'price_table', 'PricingLead'));
  tick();
  ok(await decide('G3', { outcomeKey: 'submit' }, 'PricingLead'));
  return qn;
}

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb42_unchanged');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), {
    db,
    now: () => clock,
  });
  await app.ready();
  await db.db.execute(
    sql`update value_list set active = true where list_key = 'color_type' and code = 'NATURAL'`,
  );
  // FB-53 (N1210-06): the tooling markup default moved from 0 to 15 on purpose; this file compares the
  // bodies with the default the baseline was written with.
  await db.db.execute(
    sql`update app_setting set value = '0'::jsonb where key = 'tooling_markup_default_pct'`,
  );
  const rows = await db.db.execute<{ id: string }>(sql`
    select s.sf_opportunity_id as id from sf_opportunity_snapshot s
    where not s.is_closed and s.account_id is not null
      and not exists (select 1 from quote q where q.sf_opportunity_id = s.sf_opportunity_id and q.status <> 'closed')
    order by s.sf_opportunity_id`);
  free = rows.map((r) => r.id);
}, 120_000);
afterAll(async () => {
  await app.close();
});

describe('FB-42: a role that sees the figures reads exactly what it read before', () => {
  it('PricingLead and KAM: the quote, files, summaries, timeline, Final Review summary and capacity CSV', async () => {
    const qn = await throughG3();
    const bodies: Record<string, unknown> = {};
    for (const role of ROLES_READ) {
      for (const path of [
        '',
        '/attachments',
        '/model-summaries',
        '/timeline',
        '/review-summary',
        '/capacity-evidence.csv',
      ]) {
        const res = await as(role).get(`/api/v1/quotes/${qn}${path}`);
        bodies[`${role} GET /quotes/:qn${path}`] = {
          status: res.statusCode,
          body: path.endsWith('.csv') ? res.body : res.json<unknown>(),
        };
      }
    }
    const actual = normalize(bodies) as Record<string, { body: { items?: unknown[] } }>;
    for (const [key, value] of Object.entries(actual)) {
      if (key.endsWith('/timeline')) {
        value.body.items = [...(value.body.items ?? [])].sort((a, b) =>
          JSON.stringify(a).localeCompare(JSON.stringify(b)),
        );
      }
    }
    if (process.env.UPDATE_FB42_BASELINE === '1') {
      writeFileSync(BASELINE, `${JSON.stringify(actual, null, 2)}\n`);
    }
    expect(existsSync(BASELINE), 'the baseline written on origin/main').toBe(true);
    const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as unknown;
    expect(actual).toEqual(baseline);
  });
});
