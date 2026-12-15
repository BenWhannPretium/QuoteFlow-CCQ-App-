import { QuoteNumberParams, RequestMoreTimeBody, TimeBudgetResponse } from '@ccq/contracts';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

import { auditMeta } from '../../plugins/audit';
import { requireActor } from '../../plugins/auth';
import { handleProblems } from '../../services/problem';
import type { TimeBudgetService, TimeBudgetWithTx } from '../../services/time-budget';

const security = [{ bearerAuth: [] }];

/**
 * FB-57 (N1210-19; provisional, switched off by `time_budget_enabled`): the quote's time budget from the
 * KAM's needed-by date, and "I need more time, because …". Both need `quote.read` (no new permission);
 * the service checks the quote, and for "I need more time" that the caller has the move or leads the
 * stage. With the switch off the read says only `enabled: false` and the write is refused (409).
 */
export const timeBudgetRoutes: FastifyPluginAsyncZod<{ service: TimeBudgetService }> = async (
  app,
  { service },
) => {
  const withTx =
    (req: FastifyRequest): TimeBudgetWithTx =>
    (fn) =>
      app.withTx(req, fn);

  app.get(
    '/quotes/:quoteNumber/time-budget',
    {
      config: { permission: 'quote.read' },
      schema: {
        tags: ['quotes'],
        summary:
          "FB-57: the quote's time budget from the KAM's needed-by date (business days shared across Intake to Final Review by each stage's usual pace), as one read-only line, whether the caller may say \"I need more time\", the reasons, and every note. `enabled: false` and nothing else while time budgets are switched off",
        security,
        params: QuoteNumberParams,
        response: { 200: TimeBudgetResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.view(withTx(req), requireActor(req), req.params.quoteNumber),
      ),
  );

  app.post(
    '/quotes/:quoteNumber/time-notes',
    {
      config: { permission: 'quote.read' },
      schema: {
        tags: ['quotes'],
        summary:
          'FB-57: "I need more time, because …": a reason from the time_extension_reason list, an optional note (required for Other; up to 300 characters) and an optional date they now expect to finish. Only the person whose move it is or a lead of the stage (403 otherwise); 409 while time budgets are off or the quote has no budget; 422 for an unknown reason, a missing or long note, or a past date. Pauses the time-budget notice for the stage; never changes the needed-by date or the stage. Tells the KAM in-app. Audited',
        security,
        params: QuoteNumberParams,
        body: RequestMoreTimeBody,
        response: { 201: TimeBudgetResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, async () => {
        const out = await service.askForMoreTime(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.body,
          auditMeta(req),
        );
        void reply.code(201);
        return out;
      }),
  );
};
