import {
  LikeItemEngUseBody,
  LikeItemSearchQuery,
  LikeItemSearchResponse,
  LikeItemSuggestionsQuery,
  LikeItemSuggestionsResponse,
  LikeItemUseBody,
  LikeItemUseResponse,
  QuoteNumberParams,
} from '@ccq/contracts';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

import { auditMeta } from '../../plugins/audit';
import { requireActor } from '../../plugins/auth';
import type { LikeItemService, LikeItemWithTx } from '../../services/like-item';
import { handleProblems } from '../../services/problem';

const security = [{ bearerAuth: [] }];
/** As the pricing-history routes: every role but Finance (CLAUDE.md rule 2, FB-42). RLS limits the table too. */
const commercial = 'quote.read.commercialFields' as const;

/**
 * FB-60 (N1210-23): the like-item finder. Suggestions, never decisions. 409 `like_item_finder_off` while
 * `like_item_finder_enabled` is off. The search and suggestions read; each "Use this item" writes one audit
 * row under the grant of the save it goes with.
 */
export const likeItemRoutes: FastifyPluginAsyncZod<{ service: LikeItemService }> = async (
  app,
  { service },
) => {
  const withTx =
    (req: FastifyRequest): LikeItemWithTx =>
    (fn) =>
      app.withTx(req, fn);

  app.get(
    '/like-item/search',
    {
      config: { permission: commercial },
      schema: {
        tags: ['like-item'],
        summary:
          'Like-item finder: items holding every typed word (at least two characters), those starting with the text first, one row per item, at most 10, each with its differences from what was entered. Pricing history (no customer, no price): item number and description, and the mold-number columns once like_item_pricing_history_keys maps them. Salesforce products, while switched on: item number, name and mold number',
        security,
        querystring: LikeItemSearchQuery,
        response: { 200: LikeItemSearchResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () => service.search(withTx(req), requireActor(req), req.query)),
  );

  app.get(
    '/like-item/suggestions',
    {
      config: { permission: commercial },
      schema: {
        tags: ['like-item'],
        summary:
          'Like-item finder: up to 10 items close to what was entered (same resin, same neck finish when known, sizes within like_item_tolerances), or what to enter first. Never a guess, never a decision',
        security,
        querystring: LikeItemSuggestionsQuery,
        response: { 200: LikeItemSuggestionsResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.suggestions(withTx(req), requireActor(req), req.query),
      ),
  );

  app.post(
    '/like-item/use',
    {
      // The KAM filling the intake (the draft must be the caller's own; the service checks).
      config: { permission: 'quote.create' },
      schema: {
        tags: ['like-item'],
        summary:
          '"Use this item" at intake: audit that a like-item suggestion was copied into the item\'s like item on the caller\'s own draft, with its source. The field itself is saved by the draft save',
        security,
        body: LikeItemUseBody,
        response: { 200: LikeItemUseResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.useOnDraft(withTx(req), requireActor(req), auditMeta(req), req.body),
      ),
  );

  app.post(
    '/quotes/:quoteNumber/eng-review/like-item-use',
    {
      // The grant of the Engineering save: the EngLead, or the Engineer assigned to the quote (the service
      // checks the assignment on the quote).
      config: { permission: 'engReview.edit' },
      schema: {
        tags: ['like-item'],
        summary:
          '"Use this item" on the Engineering tab: audit that a like-item suggestion was copied into the like-item note, with its source. The note itself is saved by the Engineering save',
        security,
        params: QuoteNumberParams,
        body: LikeItemEngUseBody,
        response: { 200: LikeItemUseResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.useOnQuote(
          withTx(req),
          requireActor(req),
          auditMeta(req),
          req.params.quoteNumber,
          req.body,
        ),
      ),
  );
};
