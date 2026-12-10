import { sfWriteHostProblem } from '@ccq/integrations';
import { z } from 'zod';

const nonEmpty = z.string().trim().min(1);

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    HOST: z.string().default('0.0.0.0'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),

    AUTH_MODE: z.enum(['entra', 'dev']),
    ENTRA_TENANT_ID: nonEmpty.optional(),
    /** SPA app registration (public client, redirect flow). Sent to the browser by GET /auth/config. */
    ENTRA_SPA_CLIENT_ID: nonEmpty.optional(),
    /** API app registration client id. v2 access tokens carry it as `aud`, so it is also accepted. */
    ENTRA_API_CLIENT_ID: nonEmpty.optional(),
    /** App ID URI of the API registration, e.g. api://<api-client-id>. */
    ENTRA_API_AUDIENCE: nonEmpty.optional(),
    /** Delegated scope the SPA requests and the API requires in `scp`. */
    ENTRA_API_SCOPE: nonEmpty.default('access_as_user'),
    /**
     * Prefix of the app roles this environment honours. Test and prod share one app registration, so
     * prod uses `CCQ.` (`CCQ.Admin`) and test uses `CCQ.Test.` (`CCQ.Test.Admin`): a role granted for
     * testing never carries into prod, and a test token carries no prod role.
     */
    ENTRA_ROLE_PREFIX: z
      .string()
      .trim()
      .regex(
        /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*\.$/,
        'must look like CCQ. or CCQ.Test.',
      )
      .default('CCQ.'),
    /**
     * MCP-01: Entra client ids of the AI assistants (MCP clients) allowed to call the API, comma-separated.
     * A token whose `azp` is one of them is an agent request on every route: only the routes open to
     * assistants (MCP-06: reading what its user reads). **Empty by default**, so only the web app's tokens
     * (ENTRA_SPA_CLIENT_ID) are accepted. Set on an environment only after D-MCP
     * (`04-decisions-and-risks.md`); not in `infra/`.
     */
    ENTRA_MCP_CLIENT_IDS: z
      .string()
      .transform((s) =>
        s
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      )
      .default([]),
    /**
     * MCP-07: the hosted MCP URL exactly as it is entered in Claude's custom connector: the `resource` of the
     * protected-resource metadata. Default `<APP_BASE_URL>/mcp`. Its path must be `/mcp`; https in production
     * (http only for a loopback host, the production-mode smoke). It exists so a custom domain (`11`,
     * "Claude's custom connector", open point 1) needs no code change. Optional; not in `infra/`.
     */
    MCP_RESOURCE_URL: z.url().optional(),
    /**
     * MCP-07: the scopes the metadata advertises (`scopes_supported`), comma-separated. Default
     * `<ENTRA_API_AUDIENCE>/<ENTRA_API_SCOPE>`. Each must end with `/<ENTRA_API_SCOPE>`: it can only name the
     * existing scope by another prefix (open point 3), never widen what a token may be. Optional; not in `infra/`.
     */
    MCP_OAUTH_SCOPES: z
      .string()
      .transform((s) =>
        s
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean),
      )
      .optional(),
    /** MCP-07: JSON-RPC requests a minute per user on `POST /mcp` (a tool call is one). Optional; not in `infra/`. */
    MCP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),

    /**
     * Which deployment this is. Drives the environment banner and the test mail guard. Unset reads as
     * `local` outside NODE_ENV=production; in production unset is treated as "not prod" (banner shown,
     * mail guarded), so a forgotten setting fails safe. Bicep sets it from `environmentName`.
     */
    APP_ENVIRONMENT: z.enum(['local', 'test', 'prod']).optional(),

    APP_BASE_URL: z.url(),
    GIT_SHA: nonEmpty.default('dev'),

    /** Requests per minute per signed-in user (per IP for public routes) before 429 (B-21). */
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    /** Built SPA to serve in production. Defaults to apps/web/dist relative to this bundle. */
    WEB_DIST_DIR: nonEmpty.optional(),

    /** Salesforce (B-06, read-only). fake = synthetic fixture (local, CI); live = jsforce. */
    SF_MODE: z.enum(['fake', 'live']).default('fake'),
    /**
     * How the live connector logs in. jwt = OAuth JWT bearer (certificate; SF_USERNAME + SF_PRIVATE_KEY).
     * client_credentials = OAuth client credentials (SF_CLIENT_SECRET; the session runs as the External
     * Client App's "Run As" user, and SF_LOGIN_URL must be the org's My Domain URL).
     */
    SF_AUTH_FLOW: z.enum(['jwt', 'client_credentials']).default('jwt'),
    /**
     * jwt: https://test.salesforce.com for a sandbox, https://login.salesforce.com for prod (also the JWT
     * audience). client_credentials: the My Domain URL, e.g. https://pretiumpkg.my.salesforce.com.
     */
    SF_LOGIN_URL: z.url({ protocol: /^https$/ }).default('https://test.salesforce.com'),
    /** External Client App consumer key (Rachel Dew). Not a secret. */
    SF_CLIENT_ID: nonEmpty.optional(),
    /** jwt: the read-only integration user, e.g. integrations@pretiumpkg.com. */
    SF_USERNAME: nonEmpty.optional(),
    /** jwt: PEM private key. In Azure: a Key Vault reference. Never logged. */
    SF_PRIVATE_KEY: nonEmpty.optional(),
    /** client_credentials: the consumer secret. In Azure: a Key Vault reference. Never logged. */
    SF_CLIENT_SECRET: nonEmpty.optional(),
    SF_API_VERSION: z
      .string()
      .regex(/^\d{2,3}\.0$/)
      .default('62.0'),
    /**
     * FB-29 (N19-01): the Salesforce write connection. off (default): no writer, nothing can be sent, whatever
     * the app settings say. fake: the in-memory writer (tests, local, dry runs; refused in prod). live: the
     * jsforce writer with its OWN identity below (a separate External Client App and "Run As" user with edit
     * access on the approved fields only; never the read-only user). Live is refused unless the write
     * credentials are set and either APP_ENVIRONMENT=prod or the login URL is a Salesforce sandbox.
     */
    SF_WRITE_MODE: z.enum(['off', 'fake', 'live']).default('off'),
    /** The write user's External Client App consumer key. Not a secret. */
    SF_WRITE_CLIENT_ID: nonEmpty.optional(),
    /** The write app's consumer secret. In Azure: a Key Vault reference. Never logged. */
    SF_WRITE_CLIENT_SECRET: nonEmpty.optional(),
    /**
     * The org's My Domain URL for the write user. No default on purpose: SF_LOGIN_URL defaults to
     * test.salesforce.com, which must never pass for a sandbox here.
     */
    SF_WRITE_LOGIN_URL: z.url({ protocol: /^https$/ }).optional(),
    /**
     * End-to-end tests only: the fake writer refuses the first update of each opportunity, so a failed row
     * can be seen and retried. Only with SF_WRITE_MODE=fake (refused in prod).
     */
    SF_WRITE_FAKE_FAIL_FIRST: z.coerce.number().int().min(0).max(1).default(0),
    /** Seconds between write-back worker runs; 0 disables the schedule (tests run it by hand). */
    SF_WRITE_INTERVAL_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),
    /** Delta sync interval in minutes; 0 disables the in-process schedule (manual trigger still works). */
    SF_SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(15),
    /**
     * B-13: hours between proposal-validity expiry runs (daily); 0 disables the schedule. The job only
     * flags and notifies; nothing auto-closes (D-12).
     */
    VALIDITY_EXPIRY_INTERVAL_HOURS: z.coerce.number().int().min(0).max(168).default(24),
    /**
     * FB-47: seconds between checks for the daily stalled-item reminder run (it runs once a day from
     * `stalled_reminder_hour_central`, and only while `stalled_reminders_enabled` is on); 0 disables the
     * schedule (tests run it by hand).
     */
    STALLED_REMINDER_CHECK_SECONDS: z.coerce.number().int().min(0).max(86_400).default(900),
    /**
     * FB-47, development and end-to-end only: `true` runs the stalled-item reminders at every check from
     * the configured hour instead of once a day (a retried end-to-end test needs a run of its own).
     * Refused in production.
     */
    STALLED_REMINDER_EVERY_CHECK: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),

    /**
     * B-16 attachments. sharepoint = Graph, app-only, Sites.Selected on the CCQ site (the target, M7);
     * blob = a private Azure Blob container (the fallback, same interface); local = a folder on disk
     * (development and CI only; refused in production).
     */
    FILESTORE_MODE: z.enum(['sharepoint', 'blob', 'local']).default('local'),
    /** local: where files go (relative to the API's working directory). */
    FILESTORE_LOCAL_DIR: nonEmpty.default('.data/files'),
    /** sharepoint: the CCQ site (recorded at M7; Sites.Selected is granted on it) and its library. */
    SP_SITE_ID: nonEmpty.optional(),
    SP_DRIVE_ID: nonEmpty.optional(),
    /** blob: https://<account>.blob.core.windows.net and the private container. */
    BLOB_ACCOUNT_URL: z.url({ protocol: /^https$/ }).optional(),
    BLOB_CONTAINER: nonEmpty.optional(),
    /**
     * Graph / Blob credentials. Default: the App Service managed identity (GRAPH_MI_CLIENT_ID for a
     * user-assigned one). A client secret is for a developer against the **test** site only and is
     * refused in production.
     */
    GRAPH_MI_CLIENT_ID: nonEmpty.optional(),
    GRAPH_TENANT_ID: nonEmpty.optional(),
    GRAPH_CLIENT_ID: nonEmpty.optional(),
    /** SECRET (test site only). Never logged, never in production. */
    GRAPH_CLIENT_SECRET: nonEmpty.optional(),

    /**
     * B-18 notification email. graph = Microsoft Graph `sendMail` from the shared mailbox, app-only (the
     * target; Exchange application access policy restricts it to that mailbox); smtp = mailpit on
     * localhost (`docker compose up -d mailpit`); fake = nothing leaves the process (tests, quiet dev).
     * Production allows only graph. In-app notifications work in every mode; to send no email at all set
     * the app setting `email_notifications_enabled` to false.
     */
    MAIL_MODE: z.enum(['fake', 'smtp', 'graph']).default('fake'),
    /** The shared mailbox the email is sent from (IT names it at M7). Graph sends as this mailbox. */
    MAIL_FROM: z.email().default('ccq-noreply@pretiumpkg.com'),
    /**
     * Mail guard (Graph mail outside prod): test holds real Salesforce data, so its email must not reach
     * real KAMs. Recipients on the allowlist (comma-separated addresses) get the message, subject
     * prefixed `[TEST]`. Everyone else's copy goes to MAIL_REDIRECT_TO, or is dropped (logged) when that
     * is unset. Both are refused when APP_ENVIRONMENT=prod.
     */
    MAIL_ALLOWLIST: z
      .string()
      .transform((s) =>
        s
          .split(',')
          .map((a) => a.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(z.array(z.email()))
      .optional(),
    MAIL_REDIRECT_TO: z.email().optional(),
    /** smtp: the mailpit host and port. */
    SMTP_HOST: nonEmpty.default('localhost'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
    /** Seconds between email dispatch runs; 0 disables the schedule (tests). */
    NOTIFICATION_DISPATCH_INTERVAL_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),
    /**
     * B-19: seconds each API instance caches `GET /config/public`. An admin change clears the cache on
     * the instance that made it; other instances serve the old config for at most this long. 0 = no cache.
     */
    CONFIG_CACHE_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),

    /**
     * B-27 (L-8): the Fabric mirror of this database (D&A's workspace). Both ids set = an hourly health
     * check writes `integration_run` (source fabric) and alerts Admins when the mirror stops; either
     * unset = no check (local, CI, or before the mirror exists). Not secrets.
     */
    FABRIC_WORKSPACE_ID: z.uuid().optional(),
    FABRIC_MIRRORED_DB_ID: z.uuid().optional(),
    /** Minutes between mirror health checks; 0 disables the schedule. */
    FABRIC_CHECK_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(60),
  })
  .superRefine((env, ctx) => {
    if (env.AUTH_MODE === 'dev' && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_MODE'],
        message:
          'AUTH_MODE=dev is forbidden when NODE_ENV=production. Dev auth uses fake users and must never run in production.',
      });
    }
    if (env.STALLED_REMINDER_EVERY_CHECK && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['STALLED_REMINDER_EVERY_CHECK'],
        message:
          'STALLED_REMINDER_EVERY_CHECK=true is forbidden when NODE_ENV=production. The reminders run once a day there.',
      });
    }
    if (env.SF_MODE === 'live') {
      const clientCredentials = env.SF_AUTH_FLOW === 'client_credentials';
      const required = clientCredentials
        ? (['SF_CLIENT_ID', 'SF_CLIENT_SECRET'] as const)
        : (['SF_CLIENT_ID', 'SF_USERNAME', 'SF_PRIVATE_KEY'] as const);
      for (const key of required) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when SF_MODE=live and SF_AUTH_FLOW=${env.SF_AUTH_FLOW}`,
          });
        }
      }
      const host = new URL(env.SF_LOGIN_URL).hostname;
      if (
        clientCredentials &&
        (host === 'login.salesforce.com' || host === 'test.salesforce.com')
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['SF_LOGIN_URL'],
          message:
            'SF_AUTH_FLOW=client_credentials needs the org My Domain URL (e.g. https://pretiumpkg.my.salesforce.com), not login/test.salesforce.com',
        });
      }
    }
    // FB-29: the write connection. Every refusal says why in plain words.
    if (env.SF_WRITE_MODE === 'live') {
      for (const key of [
        'SF_WRITE_CLIENT_ID',
        'SF_WRITE_CLIENT_SECRET',
        'SF_WRITE_LOGIN_URL',
      ] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when SF_WRITE_MODE=live: the write-back logs in as its own Salesforce user`,
          });
        }
      }
      if (env.SF_MODE === 'fake') {
        ctx.addIssue({
          code: 'custom',
          path: ['SF_WRITE_MODE'],
          message:
            'SF_WRITE_MODE=live is refused while SF_MODE=fake: the quotes are linked to synthetic opportunities that do not exist in any Salesforce org.',
        });
      }
      if (env.SF_WRITE_CLIENT_ID && env.SF_WRITE_CLIENT_ID === env.SF_CLIENT_ID) {
        ctx.addIssue({
          code: 'custom',
          path: ['SF_WRITE_CLIENT_ID'],
          message:
            'SF_WRITE_CLIENT_ID is the same app as the read connection: the write-back needs its own External Client App and user, never the read-only one.',
        });
      }
      if (env.SF_WRITE_LOGIN_URL) {
        const problem = sfWriteHostProblem(env.SF_WRITE_LOGIN_URL, env.APP_ENVIRONMENT ?? 'local');
        if (problem) {
          ctx.addIssue({
            code: 'custom',
            path: ['SF_WRITE_LOGIN_URL'],
            message: `SF_WRITE_MODE=live is refused: ${problem}.`,
          });
        }
      }
    }
    if (env.SF_WRITE_FAKE_FAIL_FIRST > 0 && env.SF_WRITE_MODE !== 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['SF_WRITE_FAKE_FAIL_FIRST'],
        message: 'SF_WRITE_FAKE_FAIL_FIRST is for the fake writer only (SF_WRITE_MODE=fake).',
      });
    }
    if (env.SF_WRITE_MODE === 'fake' && env.APP_ENVIRONMENT === 'prod') {
      ctx.addIssue({
        code: 'custom',
        path: ['SF_WRITE_MODE'],
        message:
          'SF_WRITE_MODE=fake is forbidden when APP_ENVIRONMENT=prod: the fake writer pretends to update Salesforce. Use off or live.',
      });
    }
    const storeRequired =
      env.FILESTORE_MODE === 'sharepoint'
        ? (['SP_SITE_ID', 'SP_DRIVE_ID'] as const)
        : env.FILESTORE_MODE === 'blob'
          ? (['BLOB_ACCOUNT_URL', 'BLOB_CONTAINER'] as const)
          : [];
    for (const key of storeRequired) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when FILESTORE_MODE=${env.FILESTORE_MODE}`,
        });
      }
    }
    if (env.FILESTORE_MODE === 'local' && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['FILESTORE_MODE'],
        message:
          'FILESTORE_MODE=local is forbidden when NODE_ENV=production. Use sharepoint (or the blob fallback).',
      });
    }
    if (env.GRAPH_CLIENT_SECRET) {
      if (env.NODE_ENV === 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['GRAPH_CLIENT_SECRET'],
          message:
            'GRAPH_CLIENT_SECRET is for the test site only; production uses the managed identity.',
        });
      }
      for (const key of ['GRAPH_TENANT_ID', 'GRAPH_CLIENT_ID'] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required with GRAPH_CLIENT_SECRET`,
          });
        }
      }
    }
    if (env.MAIL_MODE !== 'graph' && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_MODE'],
        message: `MAIL_MODE=${env.MAIL_MODE} is forbidden when NODE_ENV=production. Use graph (the shared mailbox).`,
      });
    }
    if (env.APP_ENVIRONMENT === 'prod') {
      for (const key of ['MAIL_ALLOWLIST', 'MAIL_REDIRECT_TO'] as const) {
        if (env[key] !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is for test only and is forbidden when APP_ENVIRONMENT=prod`,
          });
        }
      }
      if (env.AUTH_MODE === 'dev') {
        ctx.addIssue({
          code: 'custom',
          path: ['AUTH_MODE'],
          message: 'AUTH_MODE=dev is forbidden when APP_ENVIRONMENT=prod',
        });
      }
      // Every production safeguard below keys on NODE_ENV=production (no local file store, Graph mail
      // only, no Swagger, the proxy trust, the SPA). A prod deployment that lost the setting would start
      // in development mode with all of them off, so it does not start at all.
      if (env.NODE_ENV !== 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['NODE_ENV'],
          message: `NODE_ENV=${env.NODE_ENV} is forbidden when APP_ENVIRONMENT=prod. Set NODE_ENV=production.`,
        });
      }
      // The fake reader is the synthetic fixture: its sync would write made-up customers and
      // opportunities beside real ones (CLAUDE.md rule 8). Test may still run on it.
      if (env.SF_MODE === 'fake') {
        ctx.addIssue({
          code: 'custom',
          path: ['SF_MODE'],
          message:
            'SF_MODE=fake is forbidden when APP_ENVIRONMENT=prod: it serves the synthetic Salesforce fixture. Set SF_MODE=live.',
        });
      }
    }
    if (env.AUTH_MODE === 'entra') {
      for (const key of ['ENTRA_TENANT_ID', 'ENTRA_API_AUDIENCE', 'ENTRA_SPA_CLIENT_ID'] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when AUTH_MODE=entra`,
          });
        }
      }
    }
    // MCP-01: the web app's id must never be read as an assistant's.
    if (env.ENTRA_SPA_CLIENT_ID && env.ENTRA_MCP_CLIENT_IDS.includes(env.ENTRA_SPA_CLIENT_ID)) {
      ctx.addIssue({
        code: 'custom',
        path: ['ENTRA_MCP_CLIENT_IDS'],
        message: 'ENTRA_MCP_CLIENT_IDS must not list the web app (ENTRA_SPA_CLIENT_ID)',
      });
    }
    // MCP-07: the hosted route's settings, checked only where the route exists (AUTH_MODE=entra).
    if (env.AUTH_MODE === 'entra') {
      const url = env.MCP_RESOURCE_URL ?? defaultMcpResourceUrl(env.APP_BASE_URL);
      const problem = mcpResourceUrlProblem(url, env.NODE_ENV === 'production');
      if (problem) {
        ctx.addIssue({
          code: 'custom',
          path: [env.MCP_RESOURCE_URL ? 'MCP_RESOURCE_URL' : 'APP_BASE_URL'],
          message: `MCP_RESOURCE_URL ${problem}`,
        });
      }
      if (env.MCP_OAUTH_SCOPES) {
        // A scope is one token (RFC 6749 §3.3): no space, quote or backslash.
        const bad = env.MCP_OAUTH_SCOPES.filter(
          (s) =>
            !s.endsWith(`/${env.ENTRA_API_SCOPE}`) ||
            s === `/${env.ENTRA_API_SCOPE}` ||
            /[\s"\\]/.test(s),
        );
        if (env.MCP_OAUTH_SCOPES.length === 0 || bad.length > 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['MCP_OAUTH_SCOPES'],
            message: `MCP_OAUTH_SCOPES must list scopes that each end with /${env.ENTRA_API_SCOPE} (refused: ${bad.join(', ') || 'none listed'})`,
          });
        }
      }
    }
  });

/** MCP-07: `<APP_BASE_URL>/mcp` (the origin only: a path on APP_BASE_URL is not kept). */
export const defaultMcpResourceUrl = (appBaseUrl: string): string =>
  new URL('/mcp', appBaseUrl).toString();

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** MCP-07: why `url` cannot be the MCP resource, or null. Exported for tests. */
export function mcpResourceUrlProblem(url: string, production: boolean): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'is not a URL';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return 'must be https';
  if (production && parsed.protocol !== 'https:' && !LOOPBACK.has(parsed.hostname)) {
    return 'must be https when NODE_ENV=production';
  }
  if (parsed.pathname !== '/mcp') return 'must have the path /mcp';
  if (parsed.search || parsed.hash || parsed.username || parsed.password) {
    return 'must have no query, fragment or user name';
  }
  // Exactly as Claude sends it (RFC 8707 `resource`, canonical: lower-case scheme and host, no default port),
  // so the metadata's `resource` matches the URL typed in Claude character for character.
  if (parsed.toString() !== url)
    return `must be written in its canonical form, ${parsed.toString()}`;
  return null;
}

export type AppConfig = z.infer<typeof EnvSchema>;

/** The deployment, for the banner and the mail guard. `unset` = production with no APP_ENVIRONMENT. */
export type AppEnvironment = 'local' | 'test' | 'prod' | 'unset';

export function appEnvironment(config: AppConfig): AppEnvironment {
  return config.APP_ENVIRONMENT ?? (config.NODE_ENV === 'production' ? 'unset' : 'local');
}

/** MCP-07: the hosted MCP route's settings with their defaults applied (AUTH_MODE=entra only). */
export interface McpHostedSettings {
  /** `MCP_RESOURCE_URL`, exactly as entered in Claude. */
  resourceUrl: string;
  /** Where the protected-resource metadata is: `<origin>/.well-known/oauth-protected-resource/mcp`. */
  metadataUrl: string;
  /** `MCP_OAUTH_SCOPES`. */
  scopes: string[];
  /** `MCP_RATE_LIMIT_MAX`. */
  rateLimitMax: number;
}

export function mcpHostedSettings(config: AppConfig): McpHostedSettings {
  const resourceUrl = config.MCP_RESOURCE_URL ?? defaultMcpResourceUrl(config.APP_BASE_URL);
  return {
    resourceUrl,
    metadataUrl: new URL('/.well-known/oauth-protected-resource/mcp', resourceUrl).toString(),
    scopes: config.MCP_OAUTH_SCOPES ?? [`${config.ENTRA_API_AUDIENCE}/${config.ENTRA_API_SCOPE}`],
    rateLimitMax: config.MCP_RATE_LIMIT_MAX,
  };
}

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** Parse and validate config from the environment. Throws ConfigError with readable issues. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Treat `KEY=` (blank, as in .env.example) the same as unset so defaults and "required when" rules apply.
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ''),
  );
  const result = EnvSchema.safeParse(cleaned);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return result.data;
}

/**
 * FB-29: whether this environment can send a write, and if not, why (shown on the Admin card and given when
 * an Admin tries to switch the write-back to live). The boot-time guards above already refused a live
 * connection this environment may not use, so a configured writer is an allowed one.
 */
export function sfWriteAvailability(config: AppConfig): {
  writerMode: 'off' | 'fake' | 'live';
  liveBlockedReason: string | null;
} {
  return {
    writerMode: config.SF_WRITE_MODE,
    liveBlockedReason:
      config.SF_WRITE_MODE === 'off'
        ? 'This environment has no Salesforce write connection (SF_WRITE_MODE is off). IT must first set up a separate Salesforce write user and the app settings for it; see the write-back runbook.'
        : null,
  };
}
