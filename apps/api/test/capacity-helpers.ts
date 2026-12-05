import { MeResponse, QuoteDetail } from '@ccq/contracts';
import type { FastifyInstance } from 'fastify';
import { expect } from 'vitest';

import { asRole } from './permissions/asRole';

/**
 * FB-39 (N1203-12): only the production scheduler assigned to the quote signs capacity off (the
 * engineering lead no longer can). Test setups that need a signed-off capacity call this: the lead
 * assigns the seeded production scheduler (keeping the engineer already assigned, else the seeded
 * engineer), and the scheduler signs off. Returns the sign-off response.
 */
export async function signOffCapacity(
  app: FastifyInstance,
  quoteNumber: string,
  body: Record<string, unknown> = { status: 'approved' },
) {
  const lead = asRole(app, 'EngLead');
  const scheduler = asRole(app, 'ProductionScheduler');
  const idOf = async (who: ReturnType<typeof asRole>) =>
    MeResponse.parse((await who.get('/api/v1/me')).json()).user.id;
  const quote = await lead.get(`/api/v1/quotes/${quoteNumber}`);
  expect(quote.statusCode, quote.body).toBe(200);
  const eng = QuoteDetail.parse(quote.json()).engineering;
  const schedulerId = await idOf(scheduler);
  if (eng.assignedSchedulerId !== schedulerId) {
    const engineerId = eng.assignedEngineerId ?? (await idOf(asRole(app, 'Engineer')));
    const assigned = await lead.post(`/api/v1/quotes/${quoteNumber}/assignment`, {
      engineerId,
      schedulerId,
    });
    expect(assigned.statusCode, assigned.body).toBe(200);
  }
  // FB-44 (N1204-27): approving needs a capacity evidence row on every item (the seed, 1).
  if (body.status === 'approved') await addCapacityEvidence(app, quoteNumber);
  const res = await scheduler.put(`/api/v1/quotes/${quoteNumber}/capacity-signoff`, body);
  expect(res.statusCode, res.body).toBe(200);
  return res;
}

/**
 * FB-44 (N1204-27): give every item of the quote that has no capacity evidence one row, as the assigned
 * production scheduler (who must already be assigned), so capacity can be approved under the seeded
 * `capacity_signoff_min_evidence_per_item` (1). Items that have rows are left as they are.
 */
export async function addCapacityEvidence(app: FastifyInstance, quoteNumber: string) {
  const scheduler = asRole(app, 'ProductionScheduler');
  const analystId = MeResponse.parse((await scheduler.get('/api/v1/me')).json()).user.id;
  const quote = await scheduler.get(`/api/v1/quotes/${quoteNumber}`);
  expect(quote.statusCode, quote.body).toBe(200);
  const eng = QuoteDetail.parse(quote.json()).engineering;
  const items =
    eng.items.length > 0
      ? eng.items.map((i) => ({ itemId: i.id, rows: i.capacityEvidence }))
      : [{ itemId: undefined, rows: eng.capacityEvidence }];
  for (const { itemId, rows } of items) {
    if (rows.length > 0) continue;
    const res = await scheduler.put(`/api/v1/quotes/${quoteNumber}/capacity-evidence`, {
      ...(itemId ? { itemId } : {}),
      rows: [
        {
          site: eng.review.plantCode ?? 'AURORA',
          lineAsset: 'Line 1',
          assumedEffectivenessPct: 70,
          cycleTimeS: 14.5,
          utilizationBeforePct: 50,
          analysisDate: '2026-11-14',
          analystId,
        },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
  }
}
