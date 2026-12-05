import {
  ChooseCostingColumnBody,
  CostingColumnParams,
  ModelSummaryBulkReadAgainResponse,
  ModelSummaryListResponse,
  ModelSummaryReadAgainParams,
  ModelSummaryReadAgainResponse,
} from '@ccq/contracts';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

import { auditMeta } from '../../plugins/audit';
import { requireActor } from '../../plugins/auth';
import {
  BULK_READ_AGAIN_CAP,
  type ModelSummaryService,
  type ModelSummaryWithTx,
} from '../../services/model-summary';
import { handleProblems } from '../../services/problem';

const security = [{ bearerAuth: [] }];
const tags = ['attachments'];

/**
 * FB-40 (N1204-01): read a Quoting model again against today's maps (one version, or the Admin's bulk
 * read), and choose the costing column that prices each quote item. Every write is audited; a read is a
 * new summary row (`read_no`), never an update.
 */
export const modelSummaryRoutes: FastifyPluginAsyncZod<{ service: ModelSummaryService }> = async (
  app,
  { service },
) => {
  const withTx =
    (req: FastifyRequest): ModelSummaryWithTx =>
    (fn) =>
      app.withTx(req, fn);

  app.post(
    '/quotes/:quoteNumber/attachments/:id/model-summary/read-again',
    {
      // The kind's own check is in the service: whoever may upload that kind of model (the costing
      // workbook: the pricer and the pricing lead; the payback model: Finance; the price table: the
      // pricing lead), or an Admin.
      config: { permission: 'quote.read' },
      schema: {
        tags,
        summary:
          "FB-40: read the current version of a Quoting model again against today's model summary maps (nothing is uploaded) and keep the result as the version's next read (read_no). Whoever may upload that kind of model, or an Admin; 403 otherwise. 409 when the version is not current, or the summary is complete and the quote has left Quoting. 503 when the file store cannot be reached. Audited (model_summary.read_again, with the old and new status)",
        security,
        params: ModelSummaryReadAgainParams,
        response: { 200: ModelSummaryReadAgainResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, async () => {
        const { result } = await service.readAgain(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.params.id,
          auditMeta(req),
        );
        return result;
      }),
  );

  app.post(
    '/admin/model-summaries/read-again',
    {
      config: { permission: 'config.manage' },
      schema: {
        tags: ['admin'],
        summary: `FB-40: read again every current Quoting model version whose newest summary the maps could not read (not configured, or not recognised), oldest first, at most ${BULK_READ_AGAIN_CAP} a call; call again while \`remaining\` is above 0. Admin. Reports the counts. Audited (one row per read and one for the call)`,
        security,
        response: { 200: ModelSummaryBulkReadAgainResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.readAgainBulk(withTx(req), requireActor(req), auditMeta(req)),
      ),
  );

  app.put(
    '/quotes/:quoteNumber/items/:itemId/costing-column',
    {
      config: { permission: 'quoting.chooseCostingColumn' },
      schema: {
        tags,
        summary:
          "FB-40: choose the costing workbook's column (B, C, ...) that prices this item on the offer letter. Pricing, the pricing lead or Admin while the quote is in Quoting (not while the pricer's part is with the lead). After Pricing approval (G3) only the pricing lead, only a first choice for an item with none, only while costing_column_first_choice_after_g3 is on and until an offer letter is generated; changing an approved choice is refused (409), Admin included. 409 when a newer costing workbook was uploaded; 422 for a column the workbook does not have. Returns the refreshed summaries. Audited",
        security,
        params: CostingColumnParams,
        body: ChooseCostingColumnBody,
        response: { 200: ModelSummaryListResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, async () => {
        const { view } = await service.chooseColumn(
          withTx(req),
          requireActor(req),
          req.params.quoteNumber,
          req.params.itemId,
          req.body,
          auditMeta(req),
        );
        return view;
      }),
  );
};
