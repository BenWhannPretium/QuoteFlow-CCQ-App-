import type { QuoteDetail } from '@ccq/contracts';
import { schema, type DbClient } from '@ccq/db';
import { HANDOFF_ROLES, ROLES, holdsPermission, type Role } from '@ccq/domain';
import { and, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asRole } from './permissions/asRole';
import { freshSfDatabase } from './sf-helpers';
import { buildApp } from '../src/app';
import { testConfig } from '../src/test-utils';

/**
 * FB-53 (N1210-06): Pricing owns the tooling markup (PUT /quotes/:qn/pricing-record, `quoting.edit`,
 * unchanged), the effective markup is Pricing's, else Engineering's note, else `tooling_markup_default_pct`
 * (seeded 15), and every screen that shows the customer tooling price says which. Finance sees neither the
 * markup nor the price (the pricing record and the cost totals stay commercial). On seeded synthetic quotes.
 */
let db: DbClient;
let app: Awaited<ReturnType<typeof buildApp>>;
let quoting: { qn: string; id: string; itemId: string };
let finalReview: string;

const as = (role: Role) => asRole(app, role);
const put = (qn: string, body: Record<string, unknown>, role: Role = 'Pricing') =>
  as(role).put(`/api/v1/quotes/${qn}/pricing-record`, body);
const detail = async (qn: string, role: Role = 'PricingLead') => {
  const res = await as(role).get(`/api/v1/quotes/${qn}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<QuoteDetail>();
};
const itemTotals = async (role: Role = 'PricingLead') =>
  (await detail(quoting.qn, role)).engineering.items?.find((i) => i.id === quoting.itemId)?.review
    .costTotals;

beforeAll(async () => {
  const fresh = await freshSfDatabase('fb53_tooling_markup');
  db = fresh.client;
  app = await buildApp(testConfig({ DATABASE_URL: fresh.url, RATE_LIMIT_MAX: '100000' }), { db });
  await app.ready();
  const [q] = await db.db.execute<{ quote_number: string; id: string; item_id: string }>(sql`
    select q.quote_number, q.id, i.id as item_id from quote q
    join quote_item i on i.quote_id = q.id
    where q.stage_key = 'QUOTING' and q.status = 'active' and q.pricing_submitted_at is null
      and (select count(*) from quote_item x where x.quote_id = q.id) = 1
    order by q.quote_number limit 1`);
  expect(q).toBeDefined();
  quoting = { qn: q!.quote_number, id: q!.id, itemId: q!.item_id };
  // A customer-funded cost line of $1,000 and no markup noted by Engineering.
  await db.db.delete(schema.engCostLine).where(eq(schema.engCostLine.quoteItemId, quoting.itemId));
  await db.db
    .update(schema.engReview)
    .set({ toolingMarkupPct: null })
    .where(eq(schema.engReview.quoteItemId, quoting.itemId));
  await db.db.insert(schema.engCostLine).values({
    quoteId: quoting.id,
    quoteItemId: quoting.itemId,
    lineKey: 'molds',
    amountUsd: 1_000,
  });
  const [fr] = await db.db.execute<{ quote_number: string }>(sql`
    select quote_number from quote where stage_key = 'FINAL_REVIEW' and status = 'active'
    order by quote_number limit 1`);
  finalReview = fr!.quote_number;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('FB-53: the effective tooling markup', () => {
  it('with nothing entered, the seeded default (15 %) applies and says so', async () => {
    expect(await itemTotals()).toMatchObject({
      customerFundedUsd: 1_000,
      customerToolingPriceUsd: 1_150,
      markupPct: 15,
      markupSource: 'default',
    });
  });

  it("Engineering's note, then Pricing's markup (a real 0 included) win, in that order", async () => {
    await db.db
      .update(schema.engReview)
      .set({ toolingMarkupPct: 10 })
      .where(eq(schema.engReview.quoteItemId, quoting.itemId));
    expect(await itemTotals()).toMatchObject({
      customerToolingPriceUsd: 1_100,
      markupSource: 'engineering',
    });

    const res = await put(quoting.qn, { toolingMarkupPct: 12 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ pricingRecord: { toolingMarkupPct: number } }>().pricingRecord).toMatchObject(
      {
        toolingMarkupPct: 12,
      },
    );
    expect(await itemTotals()).toMatchObject({
      customerToolingPriceUsd: 1_120,
      markupPct: 12,
      markupSource: 'pricing',
    });
    // Audited, with the old and new value (rule 3).
    const [audit] = await db.db
      .select()
      .from(schema.auditEvent)
      .where(
        and(
          eq(schema.auditEvent.entity, 'pricing_record'),
          eq(schema.auditEvent.quoteId, quoting.id),
        ),
      )
      .orderBy(desc(schema.auditEvent.at))
      .limit(1);
    expect(audit?.action).toBe('update');
    expect(audit?.before).toMatchObject({ toolingMarkupPct: null });
    expect(audit?.after).toMatchObject({ toolingMarkupPct: 12 });

    expect((await put(quoting.qn, { toolingMarkupPct: 0 }, 'PricingLead')).statusCode).toBe(200);
    expect(await itemTotals()).toMatchObject({
      customerToolingPriceUsd: 1_000,
      markupPct: 0,
      markupSource: 'pricing',
    });
    // Cleared: Engineering's note applies again.
    expect((await put(quoting.qn, { toolingMarkupPct: null })).statusCode).toBe(200);
    expect(await itemTotals()).toMatchObject({ markupSource: 'engineering', markupPct: 10 });
  });

  it('refuses a markup outside 0 to 100 or with more than two decimals', async () => {
    for (const bad of [-1, 100.5, 12.345]) {
      const res = await put(quoting.qn, { toolingMarkupPct: bad });
      expect([400, 422], `${bad}: ${res.body}`).toContain(res.statusCode);
    }
  });

  it('refuses a locked section (past Quoting)', async () => {
    const res = await put(finalReview, { toolingMarkupPct: 12 });
    expect([409, 422], res.body).toContain(res.statusCode);
  });

  it('allowed only to the roles with quoting.edit; denied to every other role in ROLES', async () => {
    for (const role of ROLES) {
      const res = await put(quoting.qn, { toolingMarkupPct: 11 }, role);
      if (holdsPermission({ roles: [role] }, 'quoting.edit')) {
        expect(res.statusCode, `${role}: ${res.body}`).toBe(200);
      } else if (HANDOFF_ROLES.includes(role)) {
        // FB-35: the hand-off roles cannot read a quote before the award.
        expect([403, 404], `${role}: ${res.body}`).toContain(res.statusCode);
      } else {
        expect(res.statusCode, `${role}: ${res.body}`).toBe(403);
      }
    }
    expect(
      ['Pricing', 'PricingLead'].every((r) =>
        holdsPermission({ roles: [r as Role] }, 'quoting.edit'),
      ),
    ).toBe(true);
  });

  it('Finance sees neither the markup nor the customer tooling price; the KAM sees both (rule 2)', async () => {
    const finance = await detail(quoting.qn, 'Finance');
    const body = JSON.stringify(finance);
    expect(body).not.toContain('toolingMarkupPct');
    expect(body).not.toContain('customerToolingPriceUsd');
    expect(body).not.toContain('markupSource');
    const kam = await detail(quoting.qn, 'KAM');
    expect(kam.quoting.pricingRecord?.toolingMarkupPct).toBe(11);
    expect(
      kam.engineering.items?.find((i) => i.id === quoting.itemId)?.review.costTotals,
    ).toMatchObject({ markupSource: 'pricing', markupPct: 11 });
  });
});
