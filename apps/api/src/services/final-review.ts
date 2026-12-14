import {
  FINAL_REVIEW_PROBLEM_CODES,
  type FinalReviewItem,
  type FinalReviewQueueFilters,
  type FinalReviewQueueResponse,
  type ReviewSummary,
} from '@ccq/contracts';
import type { DbOrTx, Tx } from '@ccq/db';
import {
  getPricingRecord,
  getQuoteSummaryByNumber,
  listAttachments,
  listGateDecidersForQuotes,
  listGateDecisionsWithNames,
  listHoldsForQuotes,
  listPricingQueueRows,
  listUsersByIds,
  loadQuoteState,
  loadWorkflowConfigInput,
  type PricingQueueRow,
} from '@ccq/db/repos';
import {
  capitalNeed,
  flaggedForCapitalOrRisk,
  g2FilterOptions,
  FINAL_REVIEW_STAGE_KEY,
  RELEASE_GATE_KEY,
  approverRequirement,
  asQuoteId,
  asUserId,
  can,
  canReadAttachmentKind,
  canSeeCommercialFields,
  computeTimeInStage,
  filterFinalReviewQueue,
  finalReviewAvailability,
  parseWorkflowConfig,
  priceApprovalStatus,
  quotingWarnings,
  redact,
  reviewWarnings,
  sortFinalReviewQueue,
  withoutHiddenWarnings,
  type Actor,
  type FinalReviewEntry,
  type QuoteState,
  type WorkflowConfig,
} from '@ccq/domain';

import { loadAttachmentReadSettings } from './attachment-access';
import { finalReviewChecks } from './commercial';
import { engineeringView } from './engineering-view';
import { flaggedAnswersView } from './flagged-answers';
import { channelConflictFacts, intakeFactsDto } from './intake-facts';
import { loadPriceCheckEnabled, priceBelowFloorInput } from './model-summary';
import { quotingView, recordValues } from './pricing-view';
import { ServiceProblem } from './problem';
import { quoteItemSummaries } from './quote-items-view';
import { decisionDto, gateActionsFor, summaryDto, type QuoteReadService } from './quotes';

export type FinalReviewWithTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

export class FinalReviewError extends ServiceProblem {
  override name = 'FinalReviewError';
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export interface FinalReviewServiceOptions {
  quotes: QuoteReadService;
  now?: () => Date;
}

/** "Product summary" for the queue: the standard description, else the free text, truncated. */
export function productSummary(
  q: Pick<PricingQueueRow['quote'], 'structuredDescription' | 'description'>,
): string | null {
  const structured = (q.structuredDescription ?? {}) as { standard?: string | null };
  const text = structured.standard?.trim() || q.description?.trim() || null;
  return text && text.length > 140 ? `${text.slice(0, 137)}…` : text;
}

/**
 * B-12 Final Review: the approvals queue (`GET /approvals?gate=G4`) and the one-page review summary.
 * Both only READ. The G4 decision itself goes through the generic gate route (`GateService.decide`),
 * and every rule (segregation, approver tier, note + reason, proposal dates) is the domain's.
 */
export class FinalReviewService {
  private readonly now: () => Date;

  constructor(private readonly opts: FinalReviewServiceOptions) {
    this.now = opts.now ?? (() => new Date());
  }

  private static async workflow(tx: DbOrTx): Promise<WorkflowConfig> {
    return parseWorkflowConfig(await loadWorkflowConfigInput(tx));
  }

  /** Quotes waiting for the G4 decision (in scope, RLS), highest tier first, then the longest waiting. */
  async queue(
    withTx: FinalReviewWithTx,
    actor: Actor,
    query: FinalReviewQueueFilters,
  ): Promise<FinalReviewQueueResponse> {
    const now = this.now();
    return withTx(async (tx) => {
      const [ctx, workflow] = await Promise.all([
        this.opts.quotes.context(tx, actor, now),
        FinalReviewService.workflow(tx),
      ]);
      const gate = workflow.gates.find((g) => g.key === RELEASE_GATE_KEY);
      if (!gate) {
        throw new FinalReviewError(404, FINAL_REVIEW_PROBLEM_CODES.notFound, 'No gate G4');
      }
      const tierOrder = [...(ctx.model?.tiers ?? [])]
        .sort((a, b) => b.min - a.min)
        .map((t) => t.key);
      const rows = gate.enabled ? await listPricingQueueRows(tx, gate.stageKey) : [];
      const ids = rows.map((r) => r.quote.id);
      const [holds, g3, people] = await Promise.all([
        listHoldsForQuotes(tx, ids),
        listGateDecidersForQuotes(tx, ids, 'G3'),
        listUsersByIds(
          tx,
          rows.map((r) => r.pricing?.priceApprovedBy).filter((id): id is string => !!id),
        ),
      ]);
      const g2Label = (key: string | null) =>
        key
          ? (workflow.outcomes.find((o) => o.gateKey === 'G2' && o.key === key)?.label ?? key)
          : null;

      const all = rows.map((row) => {
        const q = row.quote;
        const summary = summaryDto(row, ctx);
        const entered = row.enteredStageAt ?? q.updatedAt;
        const [stay] = computeTimeInStage(
          [{ stageKey: q.stageKey, enteredAt: entered, exitedAt: null }],
          holds.filter((h) => h.quoteId === q.id),
          now,
        );
        const record = recordValues(row.pricing);
        const status = priceApprovalStatus(record);
        const approverName =
          (status.approvedById && people.find((p) => p.id === status.approvedById)?.displayName) ||
          null;
        // The domain's view of this quote for the segregation + tier checks (same inputs as G4).
        const state: QuoteState = {
          id: asQuoteId(q.id),
          stageKey: q.stageKey,
          status: q.status as QuoteState['status'],
          version: q.version,
          kamUserId: asUserId(q.kamUserId),
          assignedEngineerId: q.assignedEngineerId ? asUserId(q.assignedEngineerId) : null,
          ...(q.region ? { region: q.region } : {}),
          ...(row.accountId ? { accountId: row.accountId } : {}),
          fields: {
            prelim_capital_usd: row.prelimCapitalUsd,
            est_annual_revenue: q.estAnnualRevenue,
          },
          holds: [],
          priceApproverIds: [
            ...new Set(
              [
                status.approvedById,
                ...g3
                  .filter((d) => d.quoteId === q.id && d.quoteVersion === q.version)
                  .map((d) => d.decidedBy),
              ].filter((id): id is string => !!id),
            ),
          ].map(asUserId),
        };
        const availability = finalReviewAvailability(workflow, state, actor, {
          approverTiers: ctx.release.approverTiers,
        });
        // FB-17 (W13-22): capital needed, whatever the G2 outcome was called.
        const capitalNeeded = capitalNeed(
          {
            prelim_capital_usd: row.prelimCapitalUsd,
            prelim_capital_max_usd: row.prelimCapitalMaxUsd,
            g2_outcome: row.g2Outcome,
            capital_likely: q.capitalLikely,
          },
          ctx.commercial.derived.capitalNeededAboveUsd,
        ).needed;
        const item: FinalReviewItem = {
          ...summary,
          enteredStageAt: iso(entered),
          waitingMs: stay?.activeMs ?? 0,
          productSummary: productSummary(q),
          g2Outcome: row.g2Outcome,
          g2OutcomeLabel: g2Label(row.g2Outcome),
          g2Flag: flaggedForCapitalOrRisk({ g2Outcome: row.g2Outcome, capitalNeeded }),
          capitalNeeded,
          capitalReadiness: record?.capitalReadiness ?? null,
          priceApproved: status.approved,
          priceApprovedAt: iso(status.approvedAt),
          priceApproverId: status.approvedById,
          priceApproverName: approverName,
          canDecide: availability.canDecide,
          blockedBy: availability.blockedBy,
        };
        const entry: FinalReviewEntry = {
          quoteNumber: q.quoteNumber,
          tier: summary.priority.tier,
          score: summary.priority.score,
          waitingMs: item.waitingMs,
          g2Outcome: row.g2Outcome,
          capitalNeeded,
          capitalReadiness: item.capitalReadiness ?? null,
          kamUserId: q.kamUserId,
          searchText: [
            q.quoteNumber,
            q.sfOpportunityId,
            row.customerName,
            row.opportunityName,
            row.kamName,
            approverName,
            ...(record?.erfRefs ?? []),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase(),
        };
        return { ...entry, item };
      });

      const sorted = sortFinalReviewQueue(all, tierOrder);
      const filtered = filterFinalReviewQueue(sorted, {
        ...(query.tier ? { tiers: query.tier } : {}),
        ...(query.g2 ? { g2Outcomes: query.g2 } : {}),
        ...(query.capital ? { capitalReadiness: query.capital } : {}),
        ...(query.kam ? { kamUserId: query.kam === 'me' ? actor.userId : query.kam } : {}),
        ...(query.q ? { q: query.q } : {}),
      });
      return {
        gate: { key: gate.key, label: gate.label, stageKey: gate.stageKey, enabled: gate.enabled },
        stage: {
          key: gate.stageKey,
          label: workflow.stages.find((s) => s.key === gate.stageKey)?.label ?? gate.stageKey,
        },
        total: all.length,
        counts: {
          flagged: all.filter((e) => e.item.g2Flag).length,
          capitalPending: all.filter((e) => e.capitalReadiness === 'pending').length,
          decidable: all.filter((e) => e.item.canDecide).length,
        },
        canDecide: can(actor, gate.deciderPermission),
        g2Outcomes: g2FilterOptions(workflow),
        // Belt and braces: every role on this route reads commercial fields, but redact anyway.
        items: filtered.map((e) => redact(e.item, actor)),
      };
    });
  }

  /**
   * The one-page snapshot an approver decides from: intake, score breakdown, engineering solution and
   * capacity evidence, price approval with basis and range note, capital readiness, attachments, open
   * warnings and the decisions so far. Commercial parts are redacted per role (architecture §3.3).
   */
  async reviewSummary(
    withTx: FinalReviewWithTx,
    actor: Actor,
    quoteNumber: string,
  ): Promise<ReviewSummary> {
    const now = this.now();
    return withTx(async (tx) => {
      const [ctx, workflow] = await Promise.all([
        this.opts.quotes.context(tx, actor, now),
        FinalReviewService.workflow(tx),
      ]);
      const row = await getQuoteSummaryByNumber(tx, quoteNumber);
      if (!row) {
        throw new FinalReviewError(
          404,
          FINAL_REVIEW_PROBLEM_CODES.notFound,
          `No quote ${quoteNumber}`,
        );
      }
      const q = row.quote;
      const [state, raw, allAttachments, pricing, read] = await Promise.all([
        loadQuoteState(tx, q.id),
        listGateDecisionsWithNames(tx, q.id),
        listAttachments(tx, q.id),
        getPricingRecord(tx, q.id),
        loadAttachmentReadSettings(tx),
      ]);
      const quoteState = state!;
      // FB-42 (N1204-11): only the files the caller may open (Finance: no price table or offer letter).
      const attachments = allAttachments.filter((a) =>
        canReadAttachmentKind(actor, a.kind, quoteState, read),
      );
      const summary = summaryDto(row, ctx);
      const commercial = canSeeCommercialFields(actor);
      const [engineering, quoting] = await Promise.all([
        engineeringView(tx, actor, ctx.engQueue, q, quoteState, workflow),
        quotingView(tx, actor, workflow, q, quoteState),
      ]);
      const uploaders = await listUsersByIds(tx, [
        ...new Set(attachments.map((a) => a.uploadedBy)),
      ]);

      const decisions = raw.map((d) => decisionDto(d, q.version, workflow));
      const g2 = decisions.find((d) => d.gateKey === 'G2');
      const record = recordValues(pricing);
      const requirement = commercial
        ? approverRequirement(ctx.release.approverTiers, quoteState.fields, actor)
        : null;
      const availability = finalReviewAvailability(workflow, quoteState, actor, {
        approverTiers: ctx.release.approverTiers,
      });
      // FB-01 (F-069): terms and Legal, read-only, and the open checks that do not block.
      const checks = await finalReviewChecks(tx, ctx.commercial, q, quoteState, actor);
      // FB-54 Part A: PRICE_BELOW_FLOOR, while the price check is on; never for a reader without the figures.
      const priceBelowFloor = commercial ? await priceBelowFloorInput(tx, q.id) : undefined;
      const priceCheckEnabled = commercial && (await loadPriceCheckEnabled(tx));
      const warnings = reviewWarnings({
        qualification: summary.warnings,
        // The quoting warnings read the pricing record, which is commercial.
        quoting: commercial ? quotingWarnings(record) : [],
        g2Outcome: g2?.outcomeKey ?? null,
        g2Note: g2?.note ?? null,
        // FB-17 (W13-22): capital needed, from the figure, the flag or an old "capital required".
        // FB-42 (N1204-11): the figure stays out of the message for a reader without the figures (Finance).
        capital: withoutCapitalFigure(
          capitalNeed(quoteState.fields, ctx.commercial.derived.capitalNeededAboveUsd),
          commercial,
        ),
        priceApproved: priceApprovalStatus(record).approved,
        // FB-19: the capacity rows of every item.
        capacityEvidenceRows:
          engineering.items.length > 0
            ? engineering.items.reduce((n, i) => n + i.capacityEvidence.length, 0)
            : engineering.capacityEvidence.length,
        requirement,
        ...(priceBelowFloor ? { priceBelowFloor } : {}),
      });

      const structured = (q.structuredDescription ?? {}) as { standard?: string | null };
      const result: ReviewSummary = {
        quote: summary,
        // FB-58 (N1210-21): the answers that raise a flag; [] while switched off.
        flaggedAnswers: await flaggedAnswersView(tx, actor, q),
        // FB-19 (W13-32): every item, with its key facts, plant and machine, volume and need-by.
        items: await quoteItemSummaries(tx, actor, q),
        intake: {
          description: q.description,
          standardDescription: structured.standard ?? null,
          components: q.components,
          drawingStatus: q.drawingStatus,
          neckFinish: q.neckFinish,
          packagingType: q.packagingType,
          packagingNotes: q.packagingNotes,
          commentsForEngineering: q.commentsForEngineering,
          shipTo: (q.shipTo as ReviewSummary['intake']['shipTo']) ?? null,
          facts: intakeFactsDto(q, await channelConflictFacts(tx, q.id)),
        },
        engineering,
        quoting,
        termsAndLegal: checks.termsAndLegal,
        attachments: attachments.map((a) => ({
          id: a.id,
          kind: a.kind,
          fileName: a.fileName,
          size: a.size,
          mime: a.mime,
          uploadedByName: uploaders.find((u) => u.id === a.uploadedBy)?.displayName ?? null,
          uploadedAt: a.createdAt.toISOString(),
          webUrl: a.spWebUrl,
          available: a.storage !== null && a.storageItemId !== null,
        })),
        // FB-41 (N1204-04): the checks' warnings are already without the hidden ones.
        warnings: [
          ...checks.warnings,
          ...withoutHiddenWarnings(warnings, ctx.commercial.finalReviewHiddenWarnings),
        ],
        decisions,
        proposal: {
          issuedAt: iso(q.proposalIssuedAt),
          validityUntil: q.validityUntil,
          validityDaysDefault: ctx.release.validityDays,
        },
        inFinalReview: q.stageKey === FINAL_REVIEW_STAGE_KEY && q.status !== 'closed',
        availableActions: gateActionsFor(workflow, quoteState, ctx, summary.warnings).filter(
          (a) => a.gateKey === RELEASE_GATE_KEY,
        ),
        canDecide: availability.canDecide,
        blockedBy: availability.blockedBy,
        requirement,
        commercialRedacted: !commercial,
        priceCheckEnabled,
      };
      return result;
    });
  }
}

/** FB-42 (N1204-11): capital need as a reader without `quote.read.commercialFields` may be told it. */
function withoutCapitalFigure<T extends { prelimCapitalUsd: number | null }>(
  need: T,
  commercial: boolean,
): T {
  return commercial ? need : { ...need, prelimCapitalUsd: null };
}
