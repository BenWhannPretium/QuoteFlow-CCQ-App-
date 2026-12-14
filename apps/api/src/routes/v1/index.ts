import type { FileStore } from '@ccq/integrations';
import type { FastifyPluginAsync } from 'fastify';

import { adminRoutes } from './admin';
import { adminConfigRoutes } from './admin-config';
import { analyticsRoutes } from './analytics';
import { attachmentRoutes } from './attachments';
import { auditRoutes } from './audit';
import { authConfigRoutes } from './auth-config';
import { commercialRoutes } from './commercial';
import { configRoutes, type PublicConfigCache } from './config';
import { engineeringRoutes } from './engineering';
import { feedbackRoutes } from './feedback';
import { fieldFlagRoutes } from './field-flags';
import { finalReviewRoutes } from './final-review';
import { gateRoutes } from './gates';
import { healthRoutes } from './health';
import { intakeRoutes } from './intake';
import { likeItemRoutes } from './like-item';
import { meRoutes } from './me';
import { modelSummaryRoutes } from './model-summaries';
import { notificationRoutes } from './notifications';
import { offerLetterRoutes } from './offer-letter';
import { outcomeRoutes } from './outcome';
import { overrideRoutes } from './overrides';
import { pipelineRoutes } from './pipeline';
import { pricingRoutes } from './pricing';
import { pricingHistoryRoutes } from './pricing-history';
import { salesforceRoutes } from './salesforce';
import { sfWritebackRoutes } from './sf-writeback';
import { timeBudgetRoutes } from './time-budget';
import { timelineRoutes } from './timeline';
import type { AppDeps } from '../../app';
import type { IdentityService } from '../../auth/directory';
import type { AppConfig } from '../../config';
import type { SfSyncScheduler } from '../../jobs/sfSync';
import type { AdminConfigService } from '../../services/adminConfig';
import type { AnalyticsService } from '../../services/analytics';
import type { AttachmentService, LocalLinkSigner } from '../../services/attachments';
import type { AuditAdminService } from '../../services/auditAdmin';
import type { CommercialService } from '../../services/commercial';
import type { DashboardService } from '../../services/dashboards';
import type { EngineeringService } from '../../services/engineering';
import { FeedbackService } from '../../services/feedback';
import { FieldFlagService } from '../../services/field-flags';
import type { FinalReviewService } from '../../services/final-review';
import type { GateService } from '../../services/gateService';
import type { IntakeService } from '../../services/intake';
import type { LikeItemService } from '../../services/like-item';
import { ModelSummaryService } from '../../services/model-summary';
import type { NotificationService } from '../../services/notificationService';
import { costingReadKeepsOfferLetter, type OfferLetterService } from '../../services/offer-letter';
import type { OutcomeService } from '../../services/outcome';
import type { OverrideService } from '../../services/overrideService';
import type { PipelineService } from '../../services/pipeline';
import type { PricingService } from '../../services/pricing';
import type { PricingHistoryService } from '../../services/pricing-history';
import type { RequoteService } from '../../services/requote';
import type { SalesforceService } from '../../services/salesforce';
import type { SfWritebackService } from '../../services/sfWriteback';
import { TimeBudgetService } from '../../services/time-budget';
import type { TimelineService } from '../../services/timeline';

export interface V1Options {
  deps: AppDeps;
  version: string;
  config: AppConfig;
  identity: IdentityService;
  sfService: SalesforceService;
  sfSync: SfSyncScheduler | null;
  intakeService: IntakeService;
  gateService: GateService;
  overrideService: OverrideService;
  timelineService: TimelineService;
  auditService: AuditAdminService;
  engineeringService: EngineeringService;
  notificationService: NotificationService;
  pricingService: PricingService;
  pricingHistoryService: PricingHistoryService;
  finalReviewService: FinalReviewService;
  outcomeService: OutcomeService;
  requoteService: RequoteService;
  offerLetterService: OfferLetterService;
  commercialService: CommercialService;
  pipelineService: PipelineService;
  attachmentService: AttachmentService;
  adminConfig: AdminConfigService;
  configCache: PublicConfigCache;
  analyticsService: AnalyticsService;
  dashboardService: DashboardService;
  fileStore: FileStore;
  localSigner: LocalLinkSigner;
  /** FB-29: the Salesforce write-back (Admin → Integrations). */
  sfWritebackService: SfWritebackService;
  /** FB-60 (N1210-23): the like-item finder. */
  likeItemService: LikeItemService;
}

/**
 * Every route declares `config.permission` (or `config.public: true`); boot fails otherwise.
 * Add each new route to apps/api/test/permissions/registry.ts so the permission matrix covers it.
 */
export const v1Routes: FastifyPluginAsync<V1Options> = async (
  app,
  {
    deps,
    version,
    config,
    identity,
    sfService,
    sfSync,
    intakeService,
    gateService,
    overrideService,
    timelineService,
    auditService,
    engineeringService,
    notificationService,
    pricingService,
    pricingHistoryService,
    finalReviewService,
    outcomeService,
    requoteService,
    offerLetterService,
    commercialService,
    pipelineService,
    attachmentService,
    adminConfig,
    configCache,
    analyticsService,
    dashboardService,
    fileStore,
    localSigner,
    sfWritebackService,
    likeItemService,
  },
) => {
  // Pass only our options: forwarding `opts` would re-apply the parent's `prefix`.
  await app.register(healthRoutes, { deps, version });
  await app.register(authConfigRoutes, { config });
  await app.register(meRoutes, { config, identity });
  await app.register(configRoutes, { cache: configCache, ...(deps.now ? { now: deps.now } : {}) });
  await app.register(salesforceRoutes, { service: sfService });
  await app.register(adminRoutes, { sfSync });
  await app.register(sfWritebackRoutes, { service: sfWritebackService });
  await app.register(adminConfigRoutes, { service: adminConfig });
  await app.register(intakeRoutes, { service: intakeService });
  await app.register(gateRoutes, { service: gateService });
  await app.register(overrideRoutes, { service: overrideService });
  await app.register(timelineRoutes, { service: timelineService });
  await app.register(auditRoutes, { service: auditService });
  await app.register(engineeringRoutes, { service: engineeringService });
  await app.register(notificationRoutes, { service: notificationService });
  await app.register(pricingRoutes, { service: pricingService });
  await app.register(pricingHistoryRoutes, { service: pricingHistoryService });
  await app.register(finalReviewRoutes, { service: finalReviewService });
  await app.register(outcomeRoutes, { service: outcomeService, requote: requoteService });
  // FB-20 (F-070): the customer offer letter.
  await app.register(offerLetterRoutes, { service: offerLetterService });
  await app.register(commercialRoutes, { service: commercialService });
  await app.register(pipelineRoutes, { service: pipelineService });
  await app.register(attachmentRoutes, {
    service: attachmentService,
    store: fileStore,
    signer: localSigner,
    ...(deps.now ? { now: deps.now } : {}),
  });
  // FB-40 (N1204-01): read a Quoting model again; each item's costing column.
  await app.register(modelSummaryRoutes, {
    service: new ModelSummaryService({
      store: fileStore,
      keepsOfferLetter: costingReadKeepsOfferLetter,
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.modelSummaryBulkCap ? { bulkCap: deps.modelSummaryBulkCap } : {}),
    }),
  });
  await app.register(analyticsRoutes, {
    analytics: analyticsService,
    dashboards: dashboardService,
  });
  // B-23 "Report an issue" and Admin → Feedback.
  await app.register(feedbackRoutes, {
    service: new FeedbackService(deps.now ? { now: deps.now } : {}),
  });
  // FB-38 (N1203-10; provisional, switched off): flag an intake answer for the KAM before a send-back.
  await app.register(fieldFlagRoutes, {
    service: new FieldFlagService(deps.now ? { now: deps.now } : {}),
  });
  // FB-60 (N1210-23; provisional, on): the like-item finder at intake and on the Engineering tab.
  await app.register(likeItemRoutes, { service: likeItemService });
  // FB-57 (N1210-19; provisional, switched off): the time budget and "I need more time".
  await app.register(timeBudgetRoutes, {
    service: new TimeBudgetService({
      ...(deps.db.db ? { database: deps.db.db } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  });
};
