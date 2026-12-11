import {
  ADVISORY_LOCKS,
  withAdvisoryLock,
  withSystemContext,
  type Database,
  type DbOrTx,
} from '@ccq/db';
import {
  getSetting,
  insertAuditEvent,
  listOffersToSend,
  listStalledReminderHistory,
} from '@ccq/db/repos';
import {
  OFFER_NOT_SENT_TYPE,
  OFFER_SENT_PROMPT_AFTER_DAYS_SETTING,
  OFFER_SENT_PROMPT_ENABLED_SETTING,
  OFFER_SENT_PROMPT_MAX_SETTING,
  offerPromptDedupeKey,
  offerPromptDue,
  offerPromptText,
  offerSentSettings,
  proposalCalendarDate,
  type OfferSentSettings,
} from '@ccq/domain';
import type { Sql } from 'postgres';

import { createNotifications } from '../services/notificationService';

/**
 * FB-56 (N1210-18; provisional, `offer_sent_prompt_enabled` seeded off): "Have you sent the offer?". Run
 * once a day by FB-47's reminder schedule (the same hour, the same scheduler: no second job runner), on one
 * instance only (`pg_try_advisory_lock`): every quote waiting for the customer whose offer letter was
 * generated `offer_sent_prompt_after_days` business days ago and is not recorded as sent gets one in-app
 * notice to its KAM (`quote.offer_not_sent`), again every `offer_sent_prompt_after_days`, at most
 * `offer_sent_prompt_max` times per letter. "Not yet" holds it back.
 *
 * - **Off changes nothing**: the run reads the switch and stops (no lock, no row, no log line).
 * - **Idempotent**: the dedupe key carries the letter and the round, so a re-run writes nothing twice; the
 *   rounds already sent are read back from the notices (FB-47's history reader, keyed by the letter id).
 * - Never changes a quote; emails only if `email_default_modes` names the type. An audit row per notice.
 * - One bad quote stops only itself (a savepoint per quote). Never throws into the scheduler.
 */

export interface OfferSentPromptsLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface OfferSentPromptsDeps {
  database: Database;
  sql: Sql;
  logger: OfferSentPromptsLogger;
  now?: () => Date;
}

export interface OfferSentPromptsResult {
  outcome: 'succeeded' | 'failed' | 'skipped' | 'off';
  prompted: number;
  quoteNumbers: string[];
  failed: number;
}

const EMPTY = { prompted: 0, quoteNumbers: [] as string[], failed: 0 };

async function loadSettings(db: DbOrTx): Promise<OfferSentSettings> {
  const [enabled, afterDays, max] = await Promise.all([
    getSetting(db, OFFER_SENT_PROMPT_ENABLED_SETTING),
    getSetting(db, OFFER_SENT_PROMPT_AFTER_DAYS_SETTING),
    getSetting(db, OFFER_SENT_PROMPT_MAX_SETTING),
  ]);
  return offerSentSettings({ enabled, afterDays, max });
}

async function promptLocked(deps: OfferSentPromptsDeps, at: Date): Promise<OfferSentPromptsResult> {
  return withSystemContext(deps.database, async (tx) => {
    const settings = await loadSettings(tx);
    if (!settings.enabled) return { outcome: 'off' as const, ...EMPTY };
    const candidates = await listOffersToSend(tx, { today: proposalCalendarDate(at) });
    if (candidates.length === 0) return { outcome: 'succeeded' as const, ...EMPTY };
    // The rounds already sent, per letter (the notices carry the letter id as `stayId`).
    const history = await listStalledReminderHistory(
      tx,
      OFFER_NOT_SENT_TYPE,
      candidates.map((c) => c.quoteId),
    );

    let prompted = 0;
    let failed = 0;
    const quoteNumbers: string[] = [];
    for (const c of candidates) {
      try {
        const sent = await tx.transaction(async (sp) => {
          const prior =
            history.find((h) => h.quoteId === c.quoteId && h.stayId === c.letterId) ?? null;
          const decision = offerPromptDue({
            settings,
            facts: {
              status: c.status,
              stageKey: c.stageKey,
              letterAt: c.letterAt,
              offerSentAt: null,
              snoozedUntil: c.snoozedUntil,
              validityUntil: c.validityUntil,
            },
            prior,
            now: at,
          });
          if (!decision.due) return 0;
          const text = offerPromptText({
            quoteNumber: c.quoteNumber,
            letterAt: c.letterAt,
            round: decision.round,
            max: settings.max,
          });
          const created = await createNotifications(
            sp,
            [
              {
                userId: c.kamUserId,
                type: OFFER_NOT_SENT_TYPE,
                quoteId: c.quoteId,
                title: text.title,
                body: text.body,
                payload: {
                  stayId: c.letterId,
                  round: String(decision.round),
                  businessDays: String(decision.businessDays),
                },
                dedupeKey: offerPromptDedupeKey(c.quoteId, c.letterId, decision.round),
                at,
              },
            ],
            undefined,
            { counted: true },
          );
          if (created === 0) return 0;
          await insertAuditEvent(sp, {
            at,
            actorId: null,
            actorRoles: [],
            action: 'create',
            entity: 'offer_sent_prompt',
            entityId: c.letterId,
            quoteId: c.quoteId,
            before: null,
            after: {
              quoteNumber: c.quoteNumber,
              userId: c.kamUserId,
              round: decision.round,
              max: settings.max,
              businessDays: decision.businessDays,
            },
            createdBy: null,
          });
          return created;
        });
        if (sent > 0) {
          prompted += sent;
          quoteNumbers.push(c.quoteNumber);
        }
      } catch (err) {
        failed += 1;
        deps.logger.error(
          { quoteNumber: c.quoteNumber, code: (err as { code?: string }).code ?? 'unknown' },
          'offer-sent prompt skipped for one quote',
        );
      }
    }
    return { outcome: 'succeeded' as const, prompted, quoteNumbers, failed };
  });
}

/** One run, if the switch is on and no other instance is running one. Never throws. */
export async function runOfferSentPrompts(
  deps: OfferSentPromptsDeps,
): Promise<OfferSentPromptsResult> {
  const at = (deps.now ?? (() => new Date()))();
  try {
    const enabled = await withSystemContext(
      deps.database,
      async (tx) => (await getSetting(tx, OFFER_SENT_PROMPT_ENABLED_SETTING)) === true,
    );
    if (!enabled) return { outcome: 'off', ...EMPTY };
    const lock = await withAdvisoryLock(deps.sql, ADVISORY_LOCKS.offerSentPrompts, () =>
      promptLocked(deps, at),
    );
    if (!lock.acquired) {
      deps.logger.info({}, 'offer-sent prompts skipped: another instance holds the lock');
      return { outcome: 'skipped', ...EMPTY };
    }
    if (lock.result.outcome !== 'off') {
      deps.logger.info(
        {
          prompted: lock.result.prompted,
          quotes: lock.result.quoteNumbers.length,
          failed: lock.result.failed,
        },
        'offer-sent prompts finished',
      );
    }
    return lock.result;
  } catch (err) {
    deps.logger.error(
      { code: (err as { code?: string }).code ?? 'unknown' },
      'offer-sent prompts failed',
    );
    return { outcome: 'failed', ...EMPTY };
  }
}
