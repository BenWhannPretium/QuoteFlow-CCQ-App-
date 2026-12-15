import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { withSystemContext, type Database } from '@ccq/db';
import { ATTACHMENT_MAX_BYTES } from '@ccq/domain';
import {
  FabricRestMirrorReader,
  createFileStore,
  createGraphCredential,
  createMailTransport,
  createSalesforceReader,
  createSalesforceWriter,
  GuardedMailTransport,
  SF_WRITE_ALLOW_LIST,
  type FabricMirrorReader,
  type FileStore,
  type FileStoreConfig,
  type FileStoreLogger,
  type GraphCredentialConfig,
  type MailConfig,
  type MailGuardOptions,
  type MailTransport,
  type SalesforceReader,
  type SalesforceWriter,
  type SfLogger,
} from '@ccq/integrations';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { JWTVerifyGetKey } from 'jose';
import type { Sql } from 'postgres';

import {
  createIdentityService,
  createPgDirectory,
  unavailableDirectory,
  type UserDirectory,
} from './auth/directory';
import { createEntraVerifier } from './auth/entra';
import { clientIp } from './clientIp';
import { appEnvironment, sfWriteAvailability, type AppConfig, type AppEnvironment } from './config';
import {
  createFabricMirrorCheckScheduler,
  type FabricMirrorCheckScheduler,
} from './jobs/fabricMirrorCheck';
import {
  createNotificationDispatchScheduler,
  type NotificationDispatchScheduler,
} from './jobs/notificationDispatch';
import { runOfferSentPrompts } from './jobs/offerSentPrompts';
import { createSfSyncScheduler, type SfSyncScheduler } from './jobs/sfSync';
import { createSfWritebackScheduler, type SfWritebackScheduler } from './jobs/sfWriteback';
import {
  createStalledRemindersScheduler,
  type StalledRemindersScheduler,
} from './jobs/stalledReminders';
import { runTimeBudgetNotices } from './jobs/timeBudgetNotices';
import { createValidityExpiryScheduler, type ValidityExpiryScheduler } from './jobs/validityExpiry';
import { loggerOptions } from './logger';
import { mcpPlugin } from './mcp/plugin';
import { auditPlugin } from './plugins/audit';
import { authPlugin } from './plugins/auth';
import { problem, problemJsonPlugin, sendProblem } from './plugins/problem-json';
import { spaPlugin } from './plugins/spa';
import { requestContextPlugin } from './requestContext';
import { PublicConfigCache } from './routes/v1/config';
import { v1Routes } from './routes/v1/index';
import { AdminConfigService } from './services/adminConfig';
import { AnalyticsService } from './services/analytics';
import { AttachmentService, LocalLinkSigner } from './services/attachments';
import { AuditAdminService } from './services/auditAdmin';
import { CommercialService } from './services/commercial';
import { DashboardService } from './services/dashboards';
import { EmailContentBuilder } from './services/emailContent';
import { EngineeringService } from './services/engineering';
import { FinalReviewService } from './services/final-review';
import { GateService, type NotificationHook } from './services/gateService';
import { IntakeService } from './services/intake';
import { LikeItemService } from './services/like-item';
import { NotificationService } from './services/notificationService';
import { OfferLetterService } from './services/offer-letter';
import { OutcomeService } from './services/outcome';
import { OverrideService } from './services/overrideService';
import { PipelineService } from './services/pipeline';
import { PricingService } from './services/pricing';
import { PricingHistoryService } from './services/pricing-history';
import { QuoteReadService } from './services/quotes';
import { RequoteService } from './services/requote';
import { SalesforceService } from './services/salesforce';
import { ScoringService } from './services/scoring';
import { SfWritebackService } from './services/sfWriteback';
import { TimelineService } from './services/timeline';

export interface AppDeps {
  db: {
    ping(): Promise<boolean>;
    close(): Promise<void>;
    /** Drizzle handle for provisioning and `withTx`. Absent only in unit tests with a fake directory. */
    db?: Database;
    /** postgres.js client: background jobs take advisory locks on a reserved session. */
    sql?: Sql;
    /**
     * A separate small pool for system-context reads made inside a request transaction, so they never wait
     * on the request pool the caller is holding a connection from (`createDb` provides it).
     */
    systemDb?: Database;
  };
  /** Test seam: the Salesforce reader (defaults to SF_MODE: the synthetic fake or jsforce). */
  salesforce?: SalesforceReader;
  /**
   * Test seam (FB-29): the Salesforce writer (defaults to SF_WRITE_MODE: none, the fake or jsforce). Pass
   * `null` for "no write connection".
   */
  salesforceWriter?: SalesforceWriter | null;
  /** Test seam: the attachment store (defaults to FILESTORE_MODE: SharePoint, Blob or local). */
  fileStore?: FileStore;
  /** Test seam: replaces the Postgres-backed user directory. */
  directory?: UserDirectory;
  /** Test seam: Entra signing keys (defaults to the tenant JWKS). */
  entraKeySet?: JWTVerifyGetKey;
  /** Test seam: the clock for provisioning cache, sign-in audit windows, scoring and decisions. */
  now?: () => Date;
  /** Test seam: observes the gate decision's planned notifications (they are persisted in the decision's transaction). */
  notify?: NotificationHook;
  /** Test seam: the mail transport (defaults to MAIL_MODE: Graph, mailpit SMTP or the in-memory fake). */
  mail?: MailTransport;
  /** Test seam: the Fabric mirror reader (defaults to the REST API when FABRIC_* ids are set, B-27). */
  fabric?: FabricMirrorReader;
  /** Test seam (FB-40): how many versions the Admin's bulk "read again" takes a call (default 50). */
  modelSummaryBulkCap?: number;
}

const DEFAULT_WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url));

const isApiUrl = (url: string) => url === '/api' || url.startsWith('/api/');

declare module 'fastify' {
  interface FastifyInstance {
    /** The Salesforce delta sync (B-06); null without a database. server.ts starts its schedule. */
    sfSync: SfSyncScheduler | null;
    /** B-13: the daily proposal validity expiry flags; null without a database. server.ts starts it. */
    validityExpiry: ValidityExpiryScheduler | null;
    /** FB-47: the daily stalled-item reminders (off unless switched on); null without a database. server.ts starts it. */
    stalledReminders: StalledRemindersScheduler | null;
    /** B-18: the email dispatcher (and the 7:00 AM Central to-qualify digest); null without a database. server.ts starts it. */
    notificationDispatch: NotificationDispatchScheduler | null;
    /** B-27: the hourly Fabric mirror health check; null without a database or FABRIC_* ids. server.ts starts it. */
    fabricMirrorCheck: FabricMirrorCheckScheduler | null;
    /** FB-29: the Salesforce write-back worker; null without a database. server.ts starts it (no writer = idle). */
    sfWriteback: SfWritebackScheduler | null;
    /** B-19: the admin configuration console (tests await `adminConfig.rescore.flush()`). */
    adminConfig: AdminConfigService;
  }
}

function salesforceReaderFor(config: AppConfig, logger: SfLogger): SalesforceReader {
  if (config.SF_MODE === 'fake') return createSalesforceReader({ mode: 'fake' }, { logger });
  const login =
    config.SF_AUTH_FLOW === 'client_credentials'
      ? {
          flow: 'client_credentials' as const,
          loginUrl: config.SF_LOGIN_URL,
          clientId: config.SF_CLIENT_ID!,
          clientSecret: config.SF_CLIENT_SECRET!,
        }
      : {
          flow: 'jwt' as const,
          loginUrl: config.SF_LOGIN_URL,
          clientId: config.SF_CLIENT_ID!,
          username: config.SF_USERNAME!,
          privateKey: config.SF_PRIVATE_KEY!,
        };
  return createSalesforceReader(
    { mode: 'live', ...login, apiVersion: config.SF_API_VERSION },
    { logger },
  );
}

/** App-only Graph credentials: the managed identity, or (a developer, test site only) a client secret. */
export function graphCredentialFor(config: AppConfig): GraphCredentialConfig {
  return config.GRAPH_CLIENT_SECRET
    ? {
        kind: 'client-secret' as const,
        tenantId: config.GRAPH_TENANT_ID!,
        clientId: config.GRAPH_CLIENT_ID!,
        clientSecret: config.GRAPH_CLIENT_SECRET,
      }
    : { kind: 'managed-identity' as const, clientId: config.GRAPH_MI_CLIENT_ID };
}

const GUARD_LABELS: Record<Exclude<AppEnvironment, 'prod'>, string> = {
  local: 'LOCAL',
  test: 'TEST',
  unset: 'NOT PROD',
};

/**
 * The mail guard outside prod: Graph mail (the only transport that reaches real inboxes) goes only to
 * MAIL_ALLOWLIST, the rest to MAIL_REDIRECT_TO or nowhere. Null in prod, and for smtp/fake.
 */
export function mailGuardFor(config: AppConfig): Omit<MailGuardOptions, 'logger'> | null {
  const env = appEnvironment(config);
  if (env === 'prod' || config.MAIL_MODE !== 'graph') return null;
  return {
    label: GUARD_LABELS[env],
    allow: config.MAIL_ALLOWLIST ?? [],
    ...(config.MAIL_REDIRECT_TO ? { redirectTo: config.MAIL_REDIRECT_TO } : {}),
  };
}

/** B-18: where notification email goes. */
export function mailConfig(config: AppConfig): MailConfig {
  switch (config.MAIL_MODE) {
    case 'graph':
      return { mode: 'graph', mailbox: config.MAIL_FROM, credential: graphCredentialFor(config) };
    case 'smtp':
      return { mode: 'smtp', host: config.SMTP_HOST, port: config.SMTP_PORT };
    case 'fake':
      return { mode: 'fake' };
  }
}

export function fileStoreConfig(
  config: AppConfig,
  signer: LocalLinkSigner,
  now?: () => Date,
): FileStoreConfig {
  const credential = graphCredentialFor(config);
  switch (config.FILESTORE_MODE) {
    case 'sharepoint':
      return { mode: 'sharepoint', driveId: config.SP_DRIVE_ID!, credential };
    case 'blob':
      return {
        mode: 'blob',
        accountUrl: config.BLOB_ACCOUNT_URL!,
        container: config.BLOB_CONTAINER!,
        credential,
      };
    case 'local':
      return {
        mode: 'local',
        root: config.FILESTORE_LOCAL_DIR,
        downloadUrl: (itemId, fileName, expiresAt) => signer.sign(itemId, fileName, expiresAt),
        ...(now ? { now } : {}),
      };
  }
}

export async function buildApp(config: AppConfig, deps: AppDeps): Promise<FastifyInstance> {
  const isProd = config.NODE_ENV === 'production';

  const app = Fastify({
    logger: loggerOptions(config),
    // Unique across restarts and instances. Fastify's default is a per-process counter (req-1, req-2, …):
    // the id is the problem `traceId` users quote and `audit_event.request_id`, and it repeated after
    // every restart, so a log search by id matched unrelated requests.
    genReqId: () => randomUUID(),
    // Behind the Azure App Service front end: trust that one hop (the socket peer) only. The front end
    // appends the caller's address to X-Forwarded-For, so `true` (trust every entry) took req.ip from
    // what the caller sent. A function, not a hop count: Fastify treats a number as "trust nothing".
    trustProxy: isProd ? (_address: string, hop: number) => hop === 0 : false,
    // DR-cross-cutting-08: the router's own errors (a path parameter over maxParamLength, a malformed
    // URL) are RFC 9457 problems too, without echoing the long path back.
    frameworkErrors: (error, request, reply) => {
      const tooLong = error.code === 'FST_ERR_MAX_PARAM_LENGTH';
      const status = tooLong ? 414 : 400;
      void sendProblem(
        reply,
        problem(status, request, {
          instance: request.url.length > 200 ? `${request.url.slice(0, 200)}…` : request.url,
          detail: tooLong ? 'A value in the address is too long' : 'The address is not valid',
          code: tooLong ? 'uri_too_long' : 'bad_url',
        }),
      );
    },
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(problemJsonPlugin, { spaFallback: isProd });
  await app.register(sensible);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        // blob: for the "Report an issue" screenshot preview (an object URL of a file the user chose).
        'img-src': ["'self'", 'data:', 'blob:'],
        // MSAL: token requests (fetch) and silent renewal (hidden iframe) go to Entra.
        'connect-src': ["'self'", 'https://login.microsoftonline.com'],
        'frame-src': ['https://login.microsoftonline.com'],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': isProd ? [] : null,
      },
    },
  });
  // B-21: RATE_LIMIT_MAX requests per minute per signed-in user, not per IP: everyone behind one
  // office NAT would otherwise share one budget. preHandler runs after the auth hook has set
  // req.actor; requests without one (public routes) are keyed by client IP.
  await app.register(rateLimit, {
    max: config.RATE_LIMIT_MAX,
    timeWindow: '1 minute',
    hook: 'preHandler',
    keyGenerator: (req) => (req.actor ? `user:${req.actor.userId}` : `ip:${clientIp(req)}`),
    // The API only. In production this instance also serves the SPA: its files carry no user, so every
    // script, style and font request in the building counted against one shared `ip:<office NAT>`
    // budget, and a morning of page loads could answer 429 for JavaScript.
    // Judged on the route that matched, never on the raw URL: the router percent-decodes the path, so
    // `/%61pi/v1/…` reaches an API handler while its raw text does not start with `/api`. An unmatched
    // request (a 404) has no route and falls back to its URL.
    allowList: (req) => !isApiUrl(req.routeOptions?.url ?? req.url),
  });
  // B-16 uploads: one file per request, streamed. The limit is one byte over the 100 MB cap, so a
  // body that runs past its declared size is caught by the store (413) before the parser cuts it.
  // FB-02 (T-003): keep the uploaded name whole. Busboy's default cuts it at the last "/" (a macOS
  // name like "P&G, bottle 1/2 rev.pdf" became "2 rev.pdf"); the domain makes the stored key safe.
  await app.register(multipart, {
    limits: { fileSize: ATTACHMENT_MAX_BYTES + 1, files: 1, fields: 5, fieldSize: 2_000, parts: 6 },
    preservePath: true,
  });

  if (!isProd) {
    await app.register(swagger, {
      openapi: {
        info: { title: 'QuoteFlow API', version: config.GIT_SHA },
        servers: [{ url: config.APP_BASE_URL }],
        components: {
          securitySchemes: {
            bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT (Entra ID)' },
          },
        },
      },
      transform: jsonSchemaTransform,
    });
    await app.register(swaggerUi, { routePrefix: '/docs', staticCSP: true });
  }

  const directory =
    deps.directory ??
    (deps.db.db ? createPgDirectory(deps.db.db, deps.now) : unavailableDirectory());
  const identity = createIdentityService(directory, deps.now ? { now: deps.now } : {});

  if (appEnvironment(config) === 'unset') {
    app.log.warn(
      'APP_ENVIRONMENT is not set: showing the "not prod" banner and guarding Graph mail. Set it to test or prod.',
    );
  }
  if (config.AUTH_MODE === 'dev') {
    app.log.warn(
      '\n' +
        '!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!\n' +
        '!!  AUTH_MODE=dev: NO REAL AUTHENTICATION. Any caller can pick a persona with  !!\n' +
        '!!  the x-dev-user header. Local development only; refused in production.      !!\n' +
        '!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!',
    );
  }
  await app.register(authPlugin, {
    config,
    identity,
    ...(config.AUTH_MODE === 'entra'
      ? {
          verifyToken: createEntraVerifier({
            tenantId: config.ENTRA_TENANT_ID!,
            audiences: [config.ENTRA_API_AUDIENCE!, config.ENTRA_API_CLIENT_ID].filter(
              (a): a is string => !!a,
            ),
            requiredScope: config.ENTRA_API_SCOPE,
            rolePrefix: config.ENTRA_ROLE_PREFIX,
            // MCP-01: only the web app's tokens, and any listed assistant's (empty by default).
            spaClientId: config.ENTRA_SPA_CLIENT_ID!,
            mcpClientIds: config.ENTRA_MCP_CLIENT_IDS,
            ...(deps.entraKeySet ? { keySet: deps.entraKeySet } : {}),
          }),
        }
      : {}),
  });
  await app.register(requestContextPlugin, deps.db.db ? { database: deps.db.db } : {});
  // B-09 usage audit: async, debounced quote-view rows; services write mutation rows in their transaction.
  await app.register(auditPlugin, { database: deps.db.db, now: deps.now });

  // Salesforce (B-06): read-only. Logs carry ids and counts only, never record contents.
  const sfLog = app.log.child({ component: 'salesforce' });
  const sfLogger: SfLogger = {
    info: (obj, msg) => sfLog.info(obj, msg),
    warn: (obj, msg) => sfLog.warn(obj, msg),
    error: (obj, msg) => sfLog.error(obj, msg),
  };
  if (config.SF_MODE === 'fake' && isProd) {
    app.log.warn('SF_MODE=fake in production: Salesforce data is the synthetic fixture');
  }
  const salesforce = deps.salesforce ?? salesforceReaderFor(config, sfLogger);
  const sfService = new SalesforceService(salesforce, sfLogger, deps.now);
  const sfSync =
    deps.db.db && deps.db.sql
      ? createSfSyncScheduler(
          {
            database: deps.db.db,
            sql: deps.db.sql,
            reader: salesforce,
            logger: sfLogger,
            ...(deps.now ? { now: deps.now } : {}),
          },
          config.SF_SYNC_INTERVAL_MINUTES,
        )
      : null;
  app.decorate('sfSync', sfSync);

  // FB-29 (N19-01): the governed Salesforce write-back. Its own identity (SF_WRITE_*), off by default; the
  // boot guards (config.ts) refuse a live connection this environment may not use. Writes are queued in
  // the decision's transaction and sent by the worker, only while the write-back is switched on and live.
  const sfWriteLog = app.log.child({ component: 'salesforce-writeback' });
  const sfWriteLogger: SfLogger = {
    info: (obj, msg) => sfWriteLog.info(obj, msg),
    warn: (obj, msg) => sfWriteLog.warn(obj, msg),
    error: (obj, msg) => sfWriteLog.error(obj, msg),
  };
  const sfWriter =
    deps.salesforceWriter !== undefined
      ? deps.salesforceWriter
      : createSalesforceWriter(
          config.SF_WRITE_MODE === 'live'
            ? {
                mode: 'live',
                appEnvironment: appEnvironment(config),
                loginUrl: config.SF_WRITE_LOGIN_URL!,
                clientId: config.SF_WRITE_CLIENT_ID!,
                clientSecret: config.SF_WRITE_CLIENT_SECRET!,
                apiVersion: config.SF_API_VERSION,
              }
            : config.SF_WRITE_MODE === 'fake'
              ? { mode: 'fake', failFirstPerOpportunity: config.SF_WRITE_FAKE_FAIL_FIRST > 0 }
              : { mode: 'off' },
          { logger: sfWriteLogger },
        );
  const sfWriteEnv = sfWriteAvailability(config);
  const sfWritebackService = new SfWritebackService({
    allowList: SF_WRITE_ALLOW_LIST,
    writerMode: sfWriter ? sfWriter.mode : 'off',
    liveBlockedReason: sfWriter ? null : (sfWriteEnv.liveBlockedReason ?? 'No write connection'),
    appBaseUrl: config.APP_BASE_URL,
    log: sfWriteLog,
    ...(deps.db.db
      ? { systemTx: (fn) => withSystemContext(deps.db.systemDb ?? deps.db.db!, fn) }
      : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
  const sfWriteback =
    deps.db.db && deps.db.sql
      ? createSfWritebackScheduler(
          {
            database: deps.db.db,
            sql: deps.db.sql,
            writer: sfWriter,
            allowList: SF_WRITE_ALLOW_LIST,
            logger: sfWriteLogger,
            ...(deps.now ? { now: deps.now } : {}),
          },
          config.SF_WRITE_INTERVAL_SECONDS,
        )
      : null;
  app.decorate('sfWriteback', sfWriteback);

  // B-08 advisory scoring, quote reads and the generic gate-decision service.
  const scoring = new ScoringService();
  // FB-26 (N17-30): a linked re-quote's other quote is named even when RLS hides it (number and date
  // only), read on the system pool like FB-19's open-quote lookup.
  const quoteReads = new QuoteReadService(
    scoring,
    deps.db.db ? (fn) => withSystemContext(deps.db.systemDb ?? deps.db.db!, fn) : undefined,
    // FB-29: the KAM's reminder says QuoteFlow updates Salesforce only with a live writer connected.
    () => sfWriter?.mode === 'live',
  );
  const gateLog = app.log.child({ component: 'gates' });
  // B-18: the notifications a decision plans are written in the decision's own transaction (in-app +
  // the email outbox; see gateService). This after-commit hook only logs what was planned.
  const notify: NotificationHook = (notifications, ctx) => {
    if (notifications.length > 0) {
      gateLog.info(
        { ...ctx, notifications: notifications.map((n) => n.type) },
        'notifications planned',
      );
    }
  };
  const gateService = new GateService({
    scoring,
    quotes: quoteReads,
    notify: deps.notify ?? notify,
    sfWriteback: sfWritebackService,
    ...(deps.now ? { now: deps.now } : {}),
  });

  // B-18 notifications: the bell and preferences (reads), and the email dispatcher. Email rows are
  // written with the change that causes them; the dispatcher (every minute, advisory lock) sends them
  // from the shared mailbox and builds the 7:00 AM Central to-qualify digest.
  const notificationService = new NotificationService({
    ...(deps.now ? { now: deps.now } : {}),
    // FB-56 (N1210-17): the Admin view says whether email is live (no address is shown).
    mail: { mode: config.MAIL_MODE, senderSet: Boolean(config.MAIL_FROM) },
    ...(deps.db.db
      ? { systemTx: (fn) => withSystemContext(deps.db.systemDb ?? deps.db.db!, fn) }
      : {}),
  });
  const mailLog = app.log.child({ component: 'notification-dispatch' });
  const mailLogger = {
    info: (obj: Record<string, unknown>, msg: string) => mailLog.info(obj, msg),
    warn: (obj: Record<string, unknown>, msg: string) => mailLog.warn(obj, msg),
    error: (obj: Record<string, unknown>, msg: string) => mailLog.error(obj, msg),
  };
  const baseMailTransport =
    deps.mail ?? createMailTransport(mailConfig(config), { logger: mailLogger });
  const guard = mailGuardFor(config);
  const mailTransport = guard
    ? new GuardedMailTransport(baseMailTransport, { ...guard, logger: mailLogger })
    : baseMailTransport;
  const notificationDispatch =
    deps.db.db && deps.db.sql
      ? createNotificationDispatchScheduler(
          {
            database: deps.db.db,
            sql: deps.db.sql,
            logger: {
              info: (obj, msg) => mailLog.info(obj, msg),
              error: (obj, msg) => mailLog.error(obj, msg),
            },
            transport: mailTransport,
            from: config.MAIL_FROM,
            content: new EmailContentBuilder({
              database: deps.db.db,
              quotes: quoteReads,
              gates: gateService,
              appBaseUrl: config.APP_BASE_URL,
              now: deps.now ?? (() => new Date()),
            }),
            ...(deps.now ? { now: deps.now } : {}),
          },
          config.NOTIFICATION_DISPATCH_INTERVAL_SECONDS,
        )
      : null;
  app.decorate('notificationDispatch', notificationDispatch);

  // B-16 attachments (F-13): SharePoint via Graph (Sites.Selected), the Blob fallback, or local disk.
  // Logs carry operations, sizes and error codes only, never file names or contents.
  const fileLog = app.log.child({ component: 'attachments' });
  const fileLogger: FileStoreLogger = {
    info: (obj, msg) => fileLog.info(obj, msg),
    warn: (obj, msg) => fileLog.warn(obj, msg),
    error: (obj, msg) => fileLog.error(obj, msg),
  };
  const localSigner = new LocalLinkSigner();
  const fileStore =
    deps.fileStore ??
    createFileStore(fileStoreConfig(config, localSigner, deps.now), { logger: fileLogger });
  const attachmentService = new AttachmentService({
    store: fileStore,
    log: fileLog,
    ...(deps.now ? { now: deps.now } : {}),
  });

  // B-07 intake. A picked opportunity must be in the local snapshot (the quote's FK); a live read
  // refreshes it.
  const intakeService = new IntakeService({
    ...(deps.now ? { now: deps.now } : {}),
    scoring,
    ensureOpportunity: async (withTx, id) => (await sfService.detail(withTx, id)) !== null,
    attachments: attachmentService,
    log: app.log.child({ component: 'intake' }),
    // FB-19 (W13-33): the active quotes on an opportunity are found whoever owns them (number and KAM only).
    // On its own pool (see `createDb`): this read runs while the caller's transaction holds a connection.
    ...(deps.db.db
      ? { systemTx: (fn) => withSystemContext(deps.db.systemDb ?? deps.db.db!, fn) }
      : {}),
  });

  // B-09 governed overrides, the quote timeline + comments, and the admin audit viewer / usage report.
  const now = deps.now ? { now: deps.now } : {};
  const overrideService = new OverrideService({
    quotes: quoteReads,
    log: app.log.child({ component: 'overrides' }),
    ...now,
  });
  const timelineService = new TimelineService({
    quotes: quoteReads,
    log: app.log.child({ component: 'timeline' }),
    ...now,
  });
  const auditService = new AuditAdminService(now);
  // B-10 engineering queue and Engineering Review.
  const engineeringService = new EngineeringService({
    quotes: quoteReads,
    scoring,
    log: app.log.child({ component: 'engineering' }),
    ...now,
  });

  // B-11 pricing queue and the Quoting tab.
  const pricingService = new PricingService({
    quotes: quoteReads,
    log: app.log.child({ component: 'pricing' }),
    ...now,
  });

  // B-15 pricing history (F-11, revised): the legacy pricing app's export, imported by an Admin and
  // read from CCQ's own database. No live connection. Logs carry counts and codes only.
  const pricingHistoryService = new PricingHistoryService({
    log: app.log.child({ component: 'pricing-history' }),
    database: deps.db.db,
    ...now,
  });

  // B-12 Final Review: the approvals queue and the one-page review summary (decisions are G4 via the gate route).
  const finalReviewService = new FinalReviewService({ quotes: quoteReads, ...now });

  // B-13 customer decision: my open proposals, the Awarded hand-off, the outcomes report (G5 decisions
  // are the gate route), and the daily validity expiry job (flags + tells the KAM; never closes, D-12).
  const outcomeService = new OutcomeService({
    quotes: quoteReads,
    log: app.log.child({ component: 'outcome' }),
    ...now,
  });
  // FB-26 (N17-30): the linked re-quote of an expired quote (a new intake draft linked to the old quote).
  const requoteService = new RequoteService({
    gates: gateService,
    readOpportunity: (withTx, id) => sfService.detail(withTx, id),
    log: app.log.child({ component: 'requote' }),
    sfWriteback: sfWritebackService,
    ...(deps.db.db
      ? { systemTx: (fn) => withSystemContext(deps.db.systemDb ?? deps.db.db!, fn) }
      : {}),
    ...now,
  });
  // FB-20 (F-070): the customer offer letter (Word), stored through the same file store.
  const offerLetterService = new OfferLetterService({
    store: fileStore,
    log: app.log.child({ component: 'offer-letter' }),
    ...now,
  });
  // B-26: capital flag, commercial terms + Legal review, escalations.
  const commercialService = new CommercialService({
    quotes: quoteReads,
    log: app.log.child({ component: 'commercial' }),
    ...now,
  });
  // B-14 pipeline views: the quote list / prioritization view, the board and the CSV export.
  const pipelineService = new PipelineService({ quotes: quoteReads, ...now });

  const expiryLog = app.log.child({ component: 'validity-expiry' });
  const validityExpiry =
    deps.db.db && deps.db.sql
      ? createValidityExpiryScheduler(
          {
            database: deps.db.db,
            sql: deps.db.sql,
            logger: {
              info: (obj, msg) => expiryLog.info(obj, msg),
              error: (obj, msg) => expiryLog.error(obj, msg),
            },
            ...(deps.now ? { now: deps.now } : {}),
          },
          config.VALIDITY_EXPIRY_INTERVAL_HOURS,
        )
      : null;
  app.decorate('validityExpiry', validityExpiry);

  // FB-47 (N1208-07): reminders for stalled items, once a day; nothing happens while the switch is off.
  const stalledLog = app.log.child({ component: 'stalled-reminders' });
  const stalledReminders =
    deps.db.db && deps.db.sql
      ? createStalledRemindersScheduler(
          {
            database: deps.db.db,
            sql: deps.db.sql,
            logger: {
              info: (obj, msg) => stalledLog.info(obj, msg),
              error: (obj, msg) => stalledLog.error(obj, msg),
            },
            ...(deps.now ? { now: deps.now } : {}),
          },
          config.STALLED_REMINDER_CHECK_SECONDS,
          {
            everyCheck: config.STALLED_REMINDER_EVERY_CHECK,
            // FB-56 (N1210-18): "have you sent the offer?" rides the same daily schedule (off by default).
            daily: [
              {
                name: 'offer-sent-prompts',
                run: () =>
                  runOfferSentPrompts({
                    database: deps.db.db!,
                    sql: deps.db.sql!,
                    logger: {
                      info: (obj, msg) => stalledLog.info(obj, msg),
                      error: (obj, msg) => stalledLog.error(obj, msg),
                    },
                    ...(deps.now ? { now: deps.now } : {}),
                  }),
              },
              // FB-57 (N1210-19): "your stage has used its share of the time" (off by default).
              {
                name: 'time-budget-notices',
                run: () =>
                  runTimeBudgetNotices({
                    database: deps.db.db!,
                    sql: deps.db.sql!,
                    logger: {
                      info: (obj, msg) => stalledLog.info(obj, msg),
                      error: (obj, msg) => stalledLog.error(obj, msg),
                    },
                    ...(deps.now ? { now: deps.now } : {}),
                  }),
              },
            ],
          },
        )
      : null;
  app.decorate('stalledReminders', stalledReminders);

  // B-27 (L-8): the Fabric mirror health check, once D&A's mirror exists (both ids set).
  const fabricLog = app.log.child({ component: 'fabric-mirror' });
  const fabricReader =
    deps.fabric ??
    (config.FABRIC_WORKSPACE_ID && config.FABRIC_MIRRORED_DB_ID
      ? new FabricRestMirrorReader({
          credential: createGraphCredential({
            kind: 'managed-identity',
            clientId: config.GRAPH_MI_CLIENT_ID,
          }),
          workspaceId: config.FABRIC_WORKSPACE_ID,
          mirroredDatabaseId: config.FABRIC_MIRRORED_DB_ID,
        })
      : null);
  const fabricMirrorCheck =
    deps.db.db && deps.db.sql && fabricReader
      ? createFabricMirrorCheckScheduler(
          {
            database: deps.db.db,
            sql: deps.db.sql,
            reader: fabricReader,
            logger: {
              info: (obj, msg) => fabricLog.info(obj, msg),
              error: (obj, msg) => fabricLog.error(obj, msg),
            },
            ...(deps.now ? { now: deps.now } : {}),
          },
          config.FABRIC_CHECK_INTERVAL_MINUTES,
        )
      : null;
  app.decorate('fabricMirrorCheck', fabricMirrorCheck);

  // B-19 admin configuration console. A committed change clears this instance's /config/public cache
  // (others expire within CONFIG_CACHE_SECONDS); a scope change clears cached identities.
  const configCache = new PublicConfigCache(config.CONFIG_CACHE_SECONDS * 1000);
  const adminConfig = new AdminConfigService({
    scoring,
    database: deps.db.db,
    log: app.log.child({ component: 'admin-config' }),
    onConfigChange: () => configCache.invalidate(),
    onScopeChange: () => identity.clear(),
    connectorModes: {
      salesforce: config.SF_MODE,
      pricing: 'import',
      sharepoint: config.FILESTORE_MODE,
      mail: config.MAIL_MODE,
      // B-27: 'off' until D&A's mirror exists and its ids are set.
      fabric: fabricReader ? fabricReader.mode : 'off',
    },
    // FB-29: the settings console cannot switch the write-back to live where it is not allowed either.
    settingCheck: (key, value) => sfWritebackService.settingProblem(key, value),
    ...now,
  });
  app.decorate('adminConfig', adminConfig);

  await app.register(v1Routes, {
    prefix: '/api/v1',
    deps,
    version: config.GIT_SHA,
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
    analyticsService: new AnalyticsService(now),
    dashboardService: new DashboardService(now),
    fileStore,
    localSigner,
    sfWritebackService,
    // FB-60 (N1210-23): the like-item finder (Salesforce products only through the reader; fake until approved).
    likeItemService: new LikeItemService({
      salesforce,
      log: app.log.child({ component: 'like-item' }),
      now: deps.now,
    }),
  });

  // MCP-07: the hosted MCP route (Claude's custom connector), under Entra sign-in only: in AUTH_MODE=dev the
  // routes do not exist (Phase 0's local server covers dev). After the auth, request-context and audit
  // plugins, before the SPA. With ENTRA_MCP_CLIENT_IDS empty (every environment today) every token is refused.
  if (config.AUTH_MODE === 'entra') {
    await app.register(mcpPlugin, { config, now: deps.now });
  }

  if (isProd) {
    await app.register(spaPlugin, { root: config.WEB_DIST_DIR ?? DEFAULT_WEB_DIST });
  }

  // One hook, in order. Fastify runs onClose hooks last-registered-first, so a separate, earlier hook for
  // the scoring rescore ran *after* this one had closed the pool: a rescore still in flight at shutdown
  // lost its remaining batches and its audit summary. Everything that needs the database finishes first.
  app.addHook('onClose', async () => {
    await sfSync?.stop();
    await validityExpiry?.stop();
    await stalledReminders?.stop();
    await notificationDispatch?.stop();
    await fabricMirrorCheck?.stop();
    await sfWriteback?.stop();
    await adminConfig.rescore.flush();
    await app.audit.flush();
    await deps.db.close();
  });

  return app;
}
