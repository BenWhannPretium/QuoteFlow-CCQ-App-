import { Readable } from 'node:stream';

import {
  AssignmentBody,
  AssignmentResponse,
  BulkReassignBody,
  BulkReassignResponse,
  CapacityLoadQuery,
  CapacityLoadResponse,
  CapacityEvidenceBody,
  CapacitySignoffBody,
  EngineeringDetail,
  EngQueueQuery,
  EngQueueResponse,
  EngReviewBody,
  EngSendBackBody,
  QuoteNumberParams,
  StageTimesResponse,
} from '@ccq/contracts';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

import { auditMeta } from '../../plugins/audit';
import { requireActor } from '../../plugins/auth';
import type { EngineeringService, EngWithTx } from '../../services/engineering';
import { handleProblems } from '../../services/problem';

const security = [{ bearerAuth: [] }];

/**
 * B-10 engineering queue and Engineering Review (F-04, F-07, CR-14/15/19, DEC-26). G2 decisions go
 * through the generic gate route (gates.ts). Floors:
 * - the queue needs `engQueue.read` (EngLead, Engineer, Leadership, Admin);
 * - assignment's floor is `quote.read` because a configured backup assigner (R-04) may hold no
 *   queue.assign; the domain then requires queue.assign or the backup setting (403 otherwise);
 * - accept / edit need `engReview.edit`; the domain limits an Engineer to quotes assigned to them.
 * - FB-16 (W13-15): the capacity rows need `capacity.edit` and the sign-off `capacity.signoff`; the domain
 *   limits a production scheduler to the quotes they are assigned to as scheduler. The assignment route
 *   also sets the production scheduler (`schedulerId`), under the same floor and domain check.
 */
export const engineeringRoutes: FastifyPluginAsyncZod<{ service: EngineeringService }> = async (
  app,
  { service },
) => {
  const withTx =
    (req: FastifyRequest): EngWithTx =>
    (fn) =>
      app.withTx(req, fn);

  app.get(
    '/queue/engineering',
    {
      config: { permission: 'engQueue.read' },
      schema: {
        tags: ['engineering'],
        summary:
          'The engineering queue: open quotes in Engineering Review (in scope), ordered pinned → tier → score → oldest, with business-day aging buckets (not an SLA), assignment, completeness warnings and the caller’s own assignments',
        security,
        querystring: EngQueueQuery,
        response: { 200: EngQueueResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () => service.queue(withTx(req), requireActor(req), req.query)),
  );

  // FB-61 (N1210-24): "Capacity by line", the capacity rows on open quotes grouped by site and line.
  // Read-only, the queue's own floor (no new permission): Finance and the KAM hold no engQueue.read.
  app.get(
    '/capacity/load',
    {
      config: { permission: 'engQueue.read' },
      schema: {
        tags: ['engineering'],
        summary:
          'FB-61: the capacity rows on open quotes (not closed, offer not expired), grouped by site and then by the line typed on the row (case and extra spaces ignored; two spellings are two lines; rows with no line in "No line entered"), with each group\u2019s quote count and total allocated annual volume. Read-only; figures as stored. Groups are paged',
        security,
        querystring: CapacityLoadQuery,
        response: { 200: CapacityLoadResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.capacityLoad(withTx(req), requireActor(req), req.query),
      ),
  );

  app.get(
    '/capacity/load.csv',
    {
      config: { permission: 'engQueue.read' },
      schema: {
        tags: ['engineering'],
        summary:
          'FB-61: "Capacity by line" as a CSV (every group, one line per capacity row, with the group totals). Audited as an `export`',
        security,
        querystring: CapacityLoadQuery,
        produces: ['text/csv'],
        response: { 200: z.string() },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, async () => {
        const { fileName, lines, rows } = await service.capacityLoadCsv(
          withTx(req),
          requireActor(req),
          req.query,
          auditMeta(req),
        );
        return reply
          .type('text/csv; charset=utf-8')
          .header('content-disposition', `attachment; filename="${fileName}"`)
          .header('x-ccq-rows', String(rows))
          .send(Readable.from(lines.map((line) => `${line}\r\n`)) as unknown as string);
      }),
  );

  app.post(
    '/quotes/:quoteNumber/assignment',
    {
      config: { permission: 'quote.read' },
      schema: {
        tags: ['engineering'],
        summary:
          'Assign or reassign the engineer (EngLead, Admin or a configured backup assigner). Recorded on the timeline, audited, and the engineer is notified. Re-assigning the same engineer changes nothing. FB-16: `schedulerId` sets (null clears) the production scheduler, the second assignee, who is notified',
        security,
        params: QuoteNumberParams,
        body: AssignmentBody,
        response: { 200: AssignmentResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.assign(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.body,
          auditMeta(req),
        ),
      ),
  );

  app.post(
    '/queue/engineering/reassign',
    {
      config: { permission: 'queue.assign' },
      schema: {
        tags: ['engineering'],
        summary:
          "B-26: move an engineer's open Engineering Review work (all, or the listed quotes) to another engineer in one go, e.g. when someone leaves. Each move is recorded and announced like a single assignment",
        security,
        body: BulkReassignBody,
        response: { 200: BulkReassignResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.bulkReassign(withTx(req), requireActor(req), req.body, auditMeta(req)),
      ),
  );

  app.put(
    '/quotes/:quoteNumber/capacity-signoff',
    {
      config: { permission: 'capacity.signoff' },
      schema: {
        tags: ['engineering'],
        summary:
          "B-26: the capacity owner's G2 sign-off (approved / blocked; a block needs a note). G2 Advance needs it approved. Recorded and audited. FB-16, FB-39: the production scheduler assigned to the quote only (not the engineering lead); a block returns the work to the engineer at once and notifies the engineer, the lead and the KAM",
        security,
        params: QuoteNumberParams,
        body: CapacitySignoffBody,
        response: { 200: EngineeringDetail },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.signOffCapacity(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.body,
          auditMeta(req),
        ),
      ),
  );

  app.post(
    '/quotes/:quoteNumber/eng-review/accept',
    {
      config: { permission: 'engReview.edit' },
      schema: {
        tags: ['engineering'],
        summary:
          'Accept (start) the engineering review: the EngLead or the assigned engineer, once per stay in the queue',
        security,
        params: QuoteNumberParams,
        response: { 200: EngineeringDetail },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.accept(withTx(req), requireActor(req), req.params.quoteNumber, auditMeta(req)),
      ),
  );

  app.put(
    '/quotes/:quoteNumber/eng-review',
    {
      config: { permission: 'engReview.edit' },
      schema: {
        tags: ['engineering'],
        summary:
          'Update the Engineering Review solution fields (only the keys sent). A change to the preliminary capital rescores the quote',
        security,
        params: QuoteNumberParams,
        body: EngReviewBody,
        response: { 200: EngineeringDetail },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.updateReview(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.body,
          auditMeta(req),
        ),
      ),
  );

  app.put(
    '/quotes/:quoteNumber/capacity-evidence',
    {
      // FB-16 (W13-15): its own permission, so the production scheduler edits the rows without the solution.
      config: { permission: 'capacity.edit' },
      schema: {
        tags: ['engineering'],
        summary:
          'Replace the capacity evidence rows (CR-19): the EngLead, the assigned engineer or the assigned production scheduler. Assumed effectiveness % is always stated, never defaulted. Commercial numbers omitted by an Engineer keep their stored values',
        security,
        params: QuoteNumberParams,
        body: CapacityEvidenceBody,
        response: { 200: EngineeringDetail },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.updateCapacity(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.body,
          auditMeta(req),
        ),
      ),
  );

  app.get(
    '/quotes/:quoteNumber/capacity-evidence.csv',
    {
      // The same floor as the Engineering tab itself, which every quote reader gets read-only.
      config: { permission: 'quote.read' },
      schema: {
        tags: ['engineering'],
        summary:
          'F-061: the capacity evidence as a CSV (every row with the calculated utilization after, the basis label, the quote number and the generation time) that can support a later CER. Audited as an `export`',
        security,
        params: QuoteNumberParams,
        produces: ['text/csv'],
        response: { 200: z.string() },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, async () => {
        const { fileName, lines, rows } = await service.capacityCsv(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          auditMeta(req),
        );
        return reply
          .type('text/csv; charset=utf-8')
          .header('content-disposition', `attachment; filename="${fileName}"`)
          .header('x-ccq-rows', String(rows))
          .send(Readable.from(lines.map((line) => `${line}\r\n`)) as unknown as string);
      }),
  );

  app.get(
    '/quotes/:quoteNumber/stage-times',
    {
      config: { permission: 'quote.read' },
      schema: {
        tags: ['quotes'],
        summary: 'Time in each stage, excluding holds (computeTimeInStage); feeds B-17',
        security,
        params: QuoteNumberParams,
        response: { 200: StageTimesResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, async () => {
        const { quoteId, response } = await service.stageTimes(withTx(req), req.params.quoteNumber);
        // Reading a quote's stage history is a view of the quote (B-09 audit plugin, debounced).
        req.auditView = { entity: 'quote', entityId: quoteId, quoteId };
        return response;
      }),
  );

  // Lead review (2026-10-30): the assigned engineer submits to the engineering lead, who may send it back.
  app.post(
    '/quotes/:quoteNumber/eng-review/submit',
    {
      config: { permission: 'engReview.edit' },
      schema: {
        tags: ['engineering'],
        summary:
          "Lead review: the assigned engineer submits their part to the engineering lead, who is told. Checked against G2 Advance (less the lead's own steps); locked for the engineer until sent back",
        security,
        params: QuoteNumberParams,
        response: { 200: EngineeringDetail },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.submitToLead(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          auditMeta(req),
        ),
      ),
  );

  // FB-22 (N17-14): the production scheduler submits the capacity part to the engineering lead.
  app.post(
    '/quotes/:quoteNumber/eng-review/submit-capacity',
    {
      config: { permission: 'capacity.edit' },
      schema: {
        tags: ['engineering'],
        summary:
          "FB-22: the production scheduler assigned to the quote submits the capacity part to the engineering lead. Checked against the G2 rules that read the capacity rows (less the lead's sign-off); the rows are locked for everyone but the lead until it is sent back. The lead is told per eng_lead_notify_when (seed: once both parts are in); the engineer is told in-app",
        security,
        params: QuoteNumberParams,
        response: { 200: EngineeringDetail },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.submitCapacityToLead(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          auditMeta(req),
        ),
      ),
  );

  app.post(
    '/quotes/:quoteNumber/eng-review/send-back',
    {
      config: { permission: 'gate.G2.decide' },
      schema: {
        tags: ['engineering'],
        summary:
          'Lead review: the engineering lead sends the submitted work back with a note (required), to the engineer (default) or, FB-16, to the production scheduler assigned to the quote (`to`). Only that person is told; the work can be edited again',
        security,
        params: QuoteNumberParams,
        body: EngSendBackBody,
        response: { 200: EngineeringDetail },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.sendBack(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.body.note,
          auditMeta(req),
          req.body.to,
        ),
      ),
  );
};
