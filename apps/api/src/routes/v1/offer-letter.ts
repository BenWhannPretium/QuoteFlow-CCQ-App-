import {
  GenerateOfferLetterBody,
  GenerateOfferLetterResponse,
  OfferLetterResponse,
  OfferSentResponse,
  QuoteNumberParams,
  RecordOfferSentBody,
} from '@ccq/contracts';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

import { auditMeta } from '../../plugins/audit';
import { requireActor } from '../../plugins/auth';
import type { OfferLetterService, OfferLetterWithTx } from '../../services/offer-letter';
import { handleProblems } from '../../services/problem';

const security = [{ bearerAuth: [] }];

/**
 * FB-20 (F-070): the customer offer letter. Floors: reading needs `offer.read` (every role that reads
 * the quote), generating needs `offer.generate` (checked again on the quote: the KAM on their own,
 * a sales leader, Pricing, an Admin). The file is downloaded through `GET /attachments/:id/download`,
 * which authorizes and audits each download.
 */
export const offerLetterRoutes: FastifyPluginAsyncZod<{ service: OfferLetterService }> = async (
  app,
  { service },
) => {
  const withTx =
    (req: FastifyRequest): OfferLetterWithTx =>
    (fn) =>
      app.withTx(req, fn);

  app.get(
    '/quotes/:quoteNumber/offer-letter',
    {
      config: { permission: 'offer.read' },
      schema: {
        tags: ['outcome'],
        summary:
          'The offer letter: whether one can be generated (only after Final Review approves the quote; blockers and warnings in plain words), what it will print (the prices read from the current costing workbook, read-only), where the prices come from, and the letters generated so far (Superseded after a re-quote)',
        security,
        params: QuoteNumberParams,
        response: { 200: OfferLetterResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.view(withTx(req), requireActor(req), req.params.quoteNumber),
      ),
  );

  app.post(
    '/quotes/:quoteNumber/offer-letter',
    {
      config: { permission: 'offer.generate' },
      schema: {
        tags: ['outcome'],
        summary:
          'Generate the offer letter (Word): re-checks readiness on the server with the quote locked, needs every warning acknowledged (409 otherwise), snapshots the prices, stores the .docx as an offer_letter file and audits it (no prices or customer text in the audit row). Each call makes a new letter number',
        security,
        params: QuoteNumberParams,
        body: GenerateOfferLetterBody,
        response: { 201: GenerateOfferLetterResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, async () => {
        const out = await service.generate(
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

  // FB-56 (N1210-18; provisional, switched off by default): "Have you sent the offer?". The floor is the
  // commercial terms' own permission (`terms.edit`: the quote's KAM, a sales leader, Pricing): no new
  // permission. The service checks it again on the quote, and answers 409 while the prompt is off.
  app.post(
    '/quotes/:quoteNumber/offer-sent',
    {
      config: { permission: 'terms.edit' },
      schema: {
        tags: ['outcome'],
        summary:
          'Record that the offer letter was sent to the customer ("sent" with the date: today or earlier, never in the future, not before the first letter) or "not yet" (holds the reminder back offer_sent_prompt_after_days business days). Audited. Sends nothing outside QuoteFlow. 409 while offer_sent_prompt_enabled is off or before any letter',
        security,
        params: QuoteNumberParams,
        body: RecordOfferSentBody,
        response: { 200: OfferSentResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.recordSent(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.body,
          auditMeta(req),
        ),
      ),
  );

  app.delete(
    '/quotes/:quoteNumber/offer-sent',
    {
      config: { permission: 'terms.edit' },
      schema: {
        tags: ['outcome'],
        summary:
          'Undo "sent": only the person who recorded it, on the same day (US Central). Audited. 409 otherwise',
        security,
        params: QuoteNumberParams,
        response: { 200: OfferSentResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.undoSent(withTx(req), requireActor(req), req.params.quoteNumber, auditMeta(req)),
      ),
  );
};
