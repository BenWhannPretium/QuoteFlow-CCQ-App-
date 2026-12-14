import {
  LikeItemSearchQuery,
  LikeItemSearchResponse,
  LikeItemSuggestionsQuery,
  LikeItemSuggestionsResponse,
  LikeItemUseBody,
  LikeItemUseResponse,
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
 * `like_item_finder_enabled` is off. Reads only; `use` writes one audit row.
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
          'Like-item finder: items whose item number, name, description or mold number holds every typed word (at least two characters), those starting with the text first, at most 10, each with its differences from what was entered. Pricing history (no customer, no price) and, while switched on, Salesforce products',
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
      config: { permission: commercial },
      schema: {
        tags: ['like-item'],
        summary:
          '"Use this item": audit that a like-item suggestion was copied into the like item (intake) or the like-item note (Engineering), with its source. The field itself is saved by the normal save',
        security,
        body: LikeItemUseBody,
        response: { 200: LikeItemUseResponse },
      },
    },
    async (req, reply) =>
      handleProblems(req, reply, () =>
        service.use(withTx(req), requireActor(req), auditMeta(req), req.body),
      ),
  );
};
