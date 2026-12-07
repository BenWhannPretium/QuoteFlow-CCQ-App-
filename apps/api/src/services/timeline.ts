import type {
  CommentMention,
  CreateCommentBody,
  TimelineItem,
  TimelineQuery,
  TimelineResponse,
  UserSearchResponse,
} from '@ccq/contracts';
import { TIMELINE_PROBLEM_CODES } from '@ccq/contracts';
import type { Tx } from '@ccq/db';
import {
  findUserById,
  getQuoteByNumber,
  getSetting,
  getUserScope,
  getUserWithRoles,
  findRecentSameComment,
  insertComment,
  lockCommentAuthor,
  listCommentAuthorIds,
  listOverridesWithContext,
  listTimeline,
  listRemovedAttachmentIds,
  listUsersByIds,
  loadQuoteState,
  searchUsers,
  type TimelineRow,
} from '@ccq/db/repos';
import {
  asUserId,
  can,
  canReadAttachmentKind,
  canSeePriorityScore,
  COMMENT_MAX_MENTIONS,
  overrideActions,
  parseCommentCollapseMinutes,
  planCommentRecipients,
  plainTextOf,
  redactEventPayload,
  resolveMentions,
  sanitizeCommentBody,
  SYSTEM_CLIENT_APP,
  timelineCategory,
  timelineFilterTypes,
  type Actor,
  type Role,
} from '@ccq/domain';
import type { FastifyBaseLogger } from 'fastify';

import { loadAttachmentReadSettings } from './attachment-access';
import { decodeCursor, page } from './cursor';
import { deliverPlanned } from './handoff-notifications';
import { persistNotifications } from './notificationService';
import { overrideQuoteOf, overrideRecordOf } from './overrides-view';
import { ServiceProblem } from './problem';
import type { QuoteReadService, QuoteViewContext } from './quotes';
import { defaultScopeFrom } from '../auth/directory';
import { recordAudit, type AuditMeta } from '../plugins/audit';

export type TimelineWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** Event types that reveal the priority score or tier (hidden by `kam_can_see_peer_scores`). */
const PRIORITY_TYPES = new Set(['priority_tier_changed', 'priority_score_changed']);
/** FB-42: the events that name a file by its kind (filtered by who may open that kind). */
const FILE_EVENT_TYPES = new Set(['attachment_uploaded', 'attachment_removed']);
const OVERRIDE_TYPES = new Set([
  'override_requested',
  'override_applied',
  'override_rejected',
  'override_reverted',
]);

export interface TimelineServiceOptions {
  quotes: QuoteReadService;
  log?: FastifyBaseLogger;
  now?: () => Date;
}

const asMentionIds = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/**
 * The quote timeline (F-08): activity events and comments, newest first, with filter chips and keyset
 * paging; and comments with @mentions (sanitized markdown-lite; mentions notify the user).
 */
/** DR-engineering-06: the same comment again within this window is a double submit, not a new comment. */
const DOUBLE_SUBMIT_MS = 10_000;

export class TimelineService {
  private readonly now: () => Date;

  constructor(private readonly opts: TimelineServiceOptions) {
    this.now = opts.now ?? (() => new Date());
  }

  private async quoteOr404(tx: Tx, quoteNumber: string) {
    const quote = await getQuoteByNumber(tx, quoteNumber);
    if (!quote) {
      throw new ServiceProblem(404, TIMELINE_PROBLEM_CODES.notFound, `No quote ${quoteNumber}`);
    }
    return quote;
  }

  /** Map rows to DTOs: names for mentions, revert flags for override events, priority redaction. */
  private async items(
    tx: Tx,
    ctx: QuoteViewContext,
    quote: Awaited<ReturnType<typeof getQuoteByNumber>> & object,
    rows: TimelineRow[],
  ): Promise<TimelineItem[]> {
    const showPriority = canSeePriorityScore(
      ctx.actor,
      asUserId(quote.kamUserId),
      ctx.kamCanSeePeerScores,
    );
    const byPriority = rows.filter(
      (r) =>
        showPriority ||
        !(
          PRIORITY_TYPES.has(r.type) ||
          (OVERRIDE_TYPES.has(r.type) && r.payload.field === 'priority_tier')
        ),
    );
    // FB-42 (N1204-11): a file the reader may not open is not named to them either (as the attachment
    // list and the Quoting steps): Finance does not see the price table's or the offer letter's upload,
    // nor the costing workbook's while finance_reads_costing_workbook is off.
    const fileKindOf = (r: TimelineRow): string | null =>
      FILE_EVENT_TYPES.has(r.type) && typeof r.payload.kind === 'string'
        ? r.payload.kind
        : r.type === 'offer_letter_generated'
          ? 'offer_letter'
          : null;
    let canOpen = (_kind: string) => true;
    if (byPriority.some((r) => fileKindOf(r) !== null)) {
      const [state, readSettings] = await Promise.all([
        loadQuoteState(tx, quote.id),
        loadAttachmentReadSettings(tx),
      ]);
      canOpen = (kind) =>
        state !== undefined && canReadAttachmentKind(ctx.actor, kind, state, readSettings);
    }
    const visible = byPriority.filter((r) => {
      const kind = fileKindOf(r);
      return kind === null || canOpen(kind);
    });

    const mentionIds = [
      ...new Set(
        visible.flatMap((r) => (r.kind === 'comment' ? asMentionIds(r.payload.mentions) : [])),
      ),
    ];
    const names = new Map(
      (await listUsersByIds(tx, mentionIds)).map((u) => [u.id, u.displayName] as const),
    );

    const overrideIds = [
      ...new Set(
        visible
          .filter((r) => OVERRIDE_TYPES.has(r.type) && typeof r.payload.overrideId === 'string')
          .map((r) => r.payload.overrideId as string),
      ),
    ];
    const overrides = new Map(
      overrideIds.length
        ? (await listOverridesWithContext(tx, { quoteId: quote.id, limit: 500 })).map(
            (o) => [o.override.id, o] as const,
          )
        : [],
    );

    // FB-27 (N17-34): a file event's name links to the download unless the file has since been removed.
    const fileIds = [
      ...new Set(
        visible
          .filter(
            (r) => r.type === 'attachment_uploaded' && typeof r.payload.attachmentId === 'string',
          )
          .map((r) => r.payload.attachmentId as string),
      ),
    ];
    const removedFiles = new Set(await listRemovedAttachmentIds(tx, fileIds));

    return visible.map((r): TimelineItem => {
      const mentions: CommentMention[] = asMentionIds(r.payload.mentions)
        .filter((id) => names.has(id))
        .map((id) => ({ userId: id, name: names.get(id)! }));
      const o =
        typeof r.payload.overrideId === 'string' ? overrides.get(r.payload.overrideId) : undefined;
      return {
        id: r.id,
        kind: r.kind,
        type: r.type,
        category: r.kind === 'comment' ? 'comment' : timelineCategory(r.type),
        actorId: r.actorId,
        actorName: r.actorName,
        at: r.at.toISOString(),
        // FB-42 (N1204-11): Finance reads no figure here either (capital_needed's preliminary capital,
        // a commercial override's values), through the same redaction as the quote.
        payload:
          r.kind === 'comment'
            ? {}
            : redactEventPayload(
                r.type === 'attachment_uploaded' &&
                  typeof r.payload.attachmentId === 'string' &&
                  removedFiles.has(r.payload.attachmentId)
                  ? { ...r.payload, fileRemoved: true }
                  : r.payload,
                ctx.actor,
              ),
        comment:
          r.kind === 'comment'
            ? { body: typeof r.payload.body === 'string' ? r.payload.body : '', mentions }
            : null,
        override: o
          ? {
              id: o.override.id,
              status: o.override.status,
              canRevert:
                r.type === 'override_applied' &&
                overrideActions(
                  ctx.overrides,
                  ctx.actor,
                  overrideQuoteOf(o),
                  overrideRecordOf(o.override),
                ).canRevert,
            }
          : null,
      };
    });
  }

  async timeline(
    withTx: TimelineWithTx,
    actor: Actor,
    quoteNumber: string,
    query: TimelineQuery,
  ): Promise<{ quoteId: string; response: TimelineResponse }> {
    const before = query.cursor ? decodeCursor(query.cursor) : undefined;
    if (before === null) {
      throw new ServiceProblem(400, TIMELINE_PROBLEM_CODES.badCursor, 'The cursor is not valid');
    }
    const at = this.now();
    return withTx(async (tx) => {
      const quote = await this.quoteOr404(tx, quoteNumber);
      const ctx = await this.opts.quotes.context(tx, actor, at);
      const { types, comments } = timelineFilterTypes(query.filter);
      const rows = await listTimeline(tx, {
        quoteId: quote.id,
        types,
        comments,
        before,
        limit: query.limit + 1,
      });
      const { items, nextCursor } = page(rows, query.limit, (r) => ({ at: r.at, id: r.id }));
      return {
        quoteId: quote.id,
        response: { items: await this.items(tx, ctx, quote, items), nextCursor },
      };
    });
  }

  async comment(
    withTx: TimelineWithTx,
    actor: Actor,
    quoteNumber: string,
    body: CreateCommentBody,
    meta: AuditMeta,
  ): Promise<TimelineItem> {
    const text = sanitizeCommentBody(body.body);
    if (!text) {
      throw new ServiceProblem(422, TIMELINE_PROBLEM_CODES.rejected, 'Write a comment first', {
        errors: [{ path: '/body', message: 'Write a comment first', code: 'EMPTY' }],
      });
    }
    const at = this.now();
    return withTx(async (tx) => {
      const quote = await this.quoteOr404(tx, quoteNumber);
      const ctx = await this.opts.quotes.context(tx, actor, at);
      // DR-engineering-06: a double-click (the same text by the same person within a few seconds) is
      // one comment: the second request gets the first one back, with no second notice.
      await lockCommentAuthor(tx, quote.id, actor.userId);
      const same = await findRecentSameComment(
        tx,
        quote.id,
        actor.userId,
        text,
        new Date(at.getTime() - DOUBLE_SUBMIT_MS),
      );
      if (same) {
        const [again] = await this.items(tx, ctx, quote, [
          {
            kind: 'comment',
            id: same.id,
            type: 'comment_added',
            actorId: actor.userId,
            actorName: (await findUserById(tx, actor.userId))?.displayName ?? 'Someone',
            at: same.createdAt,
            payload: { body: same.body, mentions: same.mentions },
          },
        ]);
        return again!;
      }
      const picked = await listUsersByIds(
        tx,
        [...new Set(body.mentions)].slice(0, COMMENT_MAX_MENTIONS),
      );
      // Only people still @named in the text are mentioned (and notified).
      const mentions = resolveMentions(
        text,
        picked.filter((u) => u.active).map((u) => ({ userId: u.id, name: u.displayName })),
      );
      const row = await insertComment(tx, {
        quoteId: quote.id,
        authorId: actor.userId,
        body: text,
        mentions: mentions.map((m) => m.userId),
        createdAt: at,
        createdBy: actor.userId,
      });
      await recordAudit(tx, actor, meta, {
        at,
        action: 'create',
        entity: 'comment',
        entityId: row.id,
        quoteId: quote.id,
        after: { mentions: mentions.map((m) => m.userId), length: text.length },
      });
      const author = (await findUserById(tx, actor.userId))?.displayName ?? 'Someone';
      const excerpt = plainTextOf(text, mentions);
      // The excerpt goes only to people who can read the quote: anyone can be @named, and the comment
      // may mention prices. The others are told they were mentioned, without the text.
      const state = await loadQuoteState(tx, quote.id);
      const defaultScope = defaultScopeFrom(await getSetting(tx, 'default_scope_type'));
      const readers = new Set<string>();
      for (const m of mentions) {
        const reader: Actor = {
          userId: asUserId(m.userId),
          roles: ((await getUserWithRoles(tx, m.userId))?.roles ?? []) as Role[],
          scope: (await getUserScope(tx, m.userId)) ?? defaultScope,
          // MCP-01: the person named, as they would read it in the app (not the author's client).
          channel: 'web',
          clientApp: SYSTEM_CLIENT_APP,
        };
        if (state && can(reader, 'quote.read', state)) readers.add(m.userId);
      }
      for (const canRead of [true, false]) {
        await persistNotifications(
          tx,
          mentions
            .filter((m) => readers.has(m.userId) === canRead)
            .map((m) => ({
              type: 'comment.mention',
              recipient: { kind: 'user', userId: asUserId(m.userId) },
            })),
          {
            quoteId: quote.id,
            title: `${author} mentioned you on ${quote.quoteNumber}`,
            body: !canRead
              ? 'You were mentioned in a comment on a quote you do not have access to.'
              : excerpt.length > 280
                ? `${excerpt.slice(0, 277)}…`
                : excerpt,
            excludeUserId: actor.userId,
            // The email says who and where, never what: the comment may mention prices.
            payload: { actor: author },
          },
          this.opts.log,
        );
      }
      // FB-05 (F-034): everyone following the quote hears there is a new comment: its KAM, the current
      // assignee and stage lead, and earlier commenters. Not the author; a mentioned user gets the
      // mention instead. The email is held back a few minutes so a burst goes out as one ("3 new
      // comments"); it never carries the comment text.
      const collapseMinutes = parseCommentCollapseMinutes(
        await getSetting(tx, 'comment_email_collapse_minutes'),
      );
      await deliverPlanned(
        tx,
        planCommentRecipients({
          stageKey: quote.stageKey,
          quote: {
            kamUserId: asUserId(quote.kamUserId),
            assignedEngineerId: quote.assignedEngineerId
              ? asUserId(quote.assignedEngineerId)
              : null,
            assignedPricerId: quote.assignedPricerId ? asUserId(quote.assignedPricerId) : null,
          },
          previousCommenters: (await listCommentAuthorIds(tx, quote.id)).map(asUserId),
        }),
        actor.userId,
        () => ({
          title: `${author} commented on ${quote.quoteNumber}`,
          body: 'A new comment was posted. Open the quote to read it.',
          payload: { actor: author },
        }),
        quote.id,
        {
          exclude: new Set([actor.userId, ...mentions.map((m) => m.userId)]),
          log: this.opts.log,
          emailDelayMs: collapseMinutes * 60_000,
          at,
        },
      );
      const [item] = await this.items(tx, ctx, quote, [
        {
          kind: 'comment',
          id: row.id,
          type: 'comment_added',
          actorId: actor.userId,
          actorName: author,
          at: row.createdAt,
          payload: { body: row.body, mentions: row.mentions },
        },
      ]);
      return item!;
    });
  }

  /** The @mention picker: active users by name / UPN / email. */
  async users(withTx: TimelineWithTx, q: string, limit: number): Promise<UserSearchResponse> {
    return withTx(async (tx) => ({
      items: (await searchUsers(tx, q, limit)).map((u) => ({
        id: u.id,
        displayName: u.displayName,
        upn: u.upn,
      })),
    }));
  }
}
