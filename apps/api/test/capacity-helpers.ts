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
  const res = await scheduler.put(`/api/v1/quotes/${quoteNumber}/capacity-signoff`, body);
  expect(res.statusCode, res.body).toBe(200);
  return res;
}
