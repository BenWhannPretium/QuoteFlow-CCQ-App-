import {
  CreateFieldFlagRequest,
  FieldFlagsResponse,
  QuoteNumberParams,
  UpdateFieldFlagRequest,
} from '@ccq/contracts';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

import { auditMeta } from '../../plugins/audit';
import { requireActor } from '../../plugins/auth';
import type { FieldFlagService, FieldFlagsWithTx } from '../../services/field-flags';
import { handleProblems } from '../../services/problem';

const security = [{ bearerAuth: [] }];
const FlagParams = QuoteNumberParams.extend({ flagId: z.uuid() });

/**
 * FB-38 (N1203-10; provisional, switched off by `field_flags_enabled`): flag an intake answer for the KAM
 * before a send-back. Reading needs `quote.read`. Writing needs `quote.flagField` (the roles that decide a
 * gate) and, on the quote, a send-back to the KAM open to the caller now; with the switch off every write
 * is refused (409 `field-flags-off`). Every write is audited.
 */
export const fieldFlagRoutes: FastifyPluginAsyncZod<{ service: FieldFlagService }> = async (
  app,
  { service },
) => {
  const withTx =
    (req: FastifyRequest): FieldFlagsWithTx =>
    (fn) =>
      app.withTx(req, fn);

  app.get(
    '/quotes/:quoteNumber/field-flags',
    {
      config: { permission: 'quote.read' },
      schema: {
        tags: ['gates'],
        summary:
          "FB-38: the quote's open field flags (not yet sent with a send-back), whether the caller may flag, and the note limit. `enabled: false` and nothing else while flags are switched off",
        security,
        params: QuoteNumberParams,
        response: { 200: FieldFlagsResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.view(withTx(req), requireActor(req), req.params.quoteNumber),
      ),
  );

  app.post(
    '/quotes/:quoteNumber/field-flags',
    {
      config: { permission: 'quote.flagField' },
      schema: {
        tags: ['gates'],
        summary:
          'FB-38: flag an intake answer for the KAM, with a note. Only the person who may send the quote back to the KAM now; 409 when flags are switched off or the caller already flagged it; 422 for an unknown field or item or a blank or long note. Audited',
        security,
        params: QuoteNumberParams,
        body: CreateFieldFlagRequest,
        response: { 201: FieldFlagsResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, async () => {
        const out = await service.create(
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

  app.patch(
    '/quotes/:quoteNumber/field-flags/:flagId',
    {
      config: { permission: 'quote.flagField' },
      schema: {
        tags: ['gates'],
        summary:
          "FB-38: edit a flag's note. Only the person who flagged it, while it is open and not sent. Audited",
        security,
        params: FlagParams,
        body: UpdateFieldFlagRequest,
        response: { 200: FieldFlagsResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.change(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.params.flagId,
          req.body,
          auditMeta(req),
        ),
      ),
  );

  app.delete(
    '/quotes/:quoteNumber/field-flags/:flagId',
    {
      config: { permission: 'quote.flagField' },
      schema: {
        tags: ['gates'],
        summary:
          'FB-38: clear a flag (it is kept, marked cleared). Only the person who flagged it, while it is open and not sent. Audited',
        security,
        params: FlagParams,
        response: { 200: FieldFlagsResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.change(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.params.flagId,
          null,
          auditMeta(req),
        ),
      ),
  );
};
