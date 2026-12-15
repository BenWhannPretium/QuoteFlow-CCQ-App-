import { fileURLToPath } from 'node:url';

import { defineConfig, devices } from '@playwright/test';

/**
 * Two stacks, both on the production web build (`pnpm build` first) and a migrated, seeded DB:
 *
 * - smoke: the production API (AUTH_MODE=entra) serving the SPA, as deployed. Signed-out flows only.
 * - shell / mobile: `vite preview` proxying /api to an API in AUTH_MODE=dev, so tests sign in as
 *   each synthetic persona. The API refuses AUTH_MODE=dev under NODE_ENV=production, which is why
 *   this stack can't reuse the smoke server.
 */
const smokePort = Number(process.env.E2E_PORT ?? 3100);
const devApiPort = Number(process.env.E2E_DEV_API_PORT ?? 3101);
const webPort = Number(process.env.E2E_WEB_PORT ?? 4173);
const smokeURL = `http://localhost:${smokePort}`;
const webURL = `http://localhost:${webPort}`;
const databaseUrl = process.env.DATABASE_URL ?? 'postgres://ccq:ccq@localhost:5432/ccq';
const e2eFilesDir = fileURLToPath(new URL('../../../.data/e2e-files', import.meta.url));

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
  projects: [
    {
      name: 'smoke',
      testMatch: 'smoke.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: smokeURL },
    },
    {
      // FB-52 (N1210-02): the specs written before FB-52 run with the Legal review at Final Review.
      name: 'legal-stage-setup',
      testMatch: 'legal-stage.setup.ts',
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      name: 'shell',
      dependencies: ['legal-stage-setup'],
      testMatch: [
        'shell.spec.ts',
        'a11y.spec.ts',
        'admin-integrations.spec.ts',
        'admin-config.spec.ts',
        'intake.spec.ts',
        'g1.spec.ts',
        'overrides.spec.ts',
        'fb04.spec.ts',
        'fb10.spec.ts',
        'fb08.spec.ts',
        'engineering.spec.ts',
        'pricing.spec.ts',
        'outcome.spec.ts',
        'pipeline.spec.ts',
        'attachments.spec.ts',
        'board-perf.spec.ts',
        'dashboards.spec.ts',
        'notifications.spec.ts',
        'feedback.spec.ts',
        'labels.spec.ts',
        'workflow-integrity.spec.ts',
        'notifications-handoff.spec.ts',
        'quoting-steps.spec.ts',
        'fb15.spec.ts',
        'fb16.spec.ts',
        'fb17.spec.ts',
        'fb18.spec.ts',
        'fb19.spec.ts',
        'fb22.spec.ts',
        'fb23.spec.ts',
        'fb24.spec.ts',
        'fb26.spec.ts',
        'offer-letter.spec.ts',
        // FB-25 (Nov 17 and 18 feedback): the quote page, To qualify and Final Review.
        'fb25.spec.ts',
        // FB-27: lists, timeline and polish.
        'fb27.spec.ts',
        // FB-30 (Nov 19 feedback): Engineering and Capacity apart.
        'fb30.spec.ts',
        'fb31.spec.ts',
        // FB-29: the Salesforce write-back card (fake writer).
        'fb29.spec.ts',
        // FB-32 (Nov 19 feedback): item 1's name from Salesforce; the Color hint.
        'fb32.spec.ts',
        // FB-33 (Nov 19 feedback): words on screen.
        'fb33.spec.ts',
        // FB-34 (Dec 1 feedback): end user, distributor or filler, the channel box, competitor lost to.
        'fb34.spec.ts',
        // FB-35 (Dec 1 feedback): the hand-off roles read from the award on.
        'fb35.spec.ts',
        // FB-37 (Dec 3 feedback): Final Review and Commercial terms.
        'fb37.spec.ts',
        // FB-38 (Dec 3 feedback): say what is missing on submit; the scope question first; flags off.
        'fb38.spec.ts',
        // FB-39 (Dec 2 and 3 feedback): the promise date, file names that open, the re-quote reminder.
        'fb39.spec.ts',
        // FB-43 (Dec 4 feedback): multi-item engineering: one drawing area, switch keeps values, copy.
        'fb43.spec.ts',
        // FB-41 (Dec 4 feedback): Final Review warnings, the Legal line, one Commercial-terms line.
        'fb41.spec.ts',
        // FB-40 (Dec 4 feedback): the offer letter reads the costing workbook, a column per item.
        'fb40.spec.ts',
        // FB-44 (Dec 4 feedback): task links land on the section; the hand-off list; evidence first.
        'fb44.spec.ts',
        // FB-45 and FB-46 (Dec 8 walkthroughs): capital from the cost lines; letdown, like item, MDPE.
        'fb45-46.spec.ts',
        // FB-48 (Dec 9 sessions): colour added, In-house / Custom colour, the like item, the form link.
        'fb48.spec.ts',
        // FB-49 (Dec 9 sessions): a distributor customer needs the end user.
        'fb49.spec.ts',
        // FB-50 (Dec 9 sessions): Pricing's engineering summary, every item side by side.
        'fb50.spec.ts',
        // FB-51 (Dec 9 sessions): a resin blend as percent-and-resin rows.
        'fb51.spec.ts',
        // FB-59 (Dec 10 feedback): "Customer accepts several" at intake and on the Engineering tab.
        'fb59.spec.ts',
        // MCP-04 (P0-4): the wizard marks the answers an assistant filled.
        'mcp04.spec.ts',
        // UX proposals approved 2026-11-17 (docs/audit/03-ux-proposals.md), one spec per area.
        'ux-tabs.spec.ts',
        'ux-quote-header.spec.ts',
        'ux-command-center.spec.ts',
        'ux-decisions.spec.ts',
        'ux-a11y.spec.ts',
        // FB-61: read-only, no settings changed.
        'fb61.spec.ts',
        // FB-62: no settings changed (the switch is read as seeded, on).
        'fb62.spec.ts',
      ],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-36 (Dec 1 feedback): who receives an award. It switches two global app settings on, so it runs
      // after the other projects (and switches them off again when it ends).
      name: 'fb36',
      testMatch: ['fb36.spec.ts'],
      dependencies: ['shell', 'mobile'],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-37 (N1203-01): `g4_required_checks` with the Legal review in it. A global app setting, so it
      // runs after every other project (fb36 included) and puts the setting back when it ends.
      name: 'fb37-settings',
      testMatch: ['fb37-legal-required.spec.ts'],
      dependencies: ['shell', 'mobile', 'fb36'],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-38 (N1203-10): `field_flags_enabled` on for the flag-a-field flow. A global app setting, so it
      // runs after every other project and switches it off again when it ends.
      name: 'fb38-flags',
      testMatch: ['fb38-flags.spec.ts'],
      dependencies: ['shell', 'mobile', 'fb36', 'fb37-settings'],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-42 (Dec 4 feedback): Finance's costing workbook, CSR teams and the CSR switch. Global app
      // settings, so it runs after every other project and puts each back when it ends.
      name: 'fb42-settings',
      testMatch: ['fb42.spec.ts'],
      dependencies: ['shell', 'mobile', 'fb36', 'fb37-settings', 'fb38-flags'],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-47 (N1208-07): the stalled-item reminders switched on, and one quote's stay moved back in the
      // database. Global app settings, so it runs after every other project and puts each back.
      name: 'fb47-reminders',
      testMatch: ['fb47.spec.ts'],
      dependencies: ['shell', 'mobile', 'fb36', 'fb37-settings', 'fb38-flags', 'fb42-settings'],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-52, FB-53 and FB-55 (bundle D; FB-54 is cut): the Legal review at Commit & Hand Off (the seed),
      // the tooling markup and the offer letter. Global app settings, so it runs after every other
      // project and puts each back when it ends.
      name: 'fb52-55',
      testMatch: ['fb52-55.spec.ts'],
      dependencies: [
        'shell',
        'mobile',
        'fb36',
        'fb37-settings',
        'fb38-flags',
        'fb42-settings',
        'fb47-reminders',
      ],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-58 and FB-63 (Dec 10 feedback): a global switch and the KAM persona's own preference, so after
      // every other project; each spec puts its setting back when it ends.
      name: 'fb58-63-settings',
      testMatch: ['fb58.spec.ts', 'fb63.spec.ts'],
      dependencies: [
        'shell',
        'mobile',
        'fb36',
        'fb37-settings',
        'fb38-flags',
        'fb42-settings',
        'fb47-reminders',
        'fb52-55',
      ],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-56 (N1210-18): the offer-sent prompt switched on and a synthetic costing map. Global app
      // settings, so it runs after every other project and puts each back.
      name: 'fb56-settings',
      testMatch: ['fb56.spec.ts'],
      dependencies: [
        'shell',
        'mobile',
        'fb36',
        'fb37-settings',
        'fb38-flags',
        'fb42-settings',
        'fb47-reminders',
        'fb52-55',
        'fb58-63-settings',
      ],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-54 Part A (N1210-05): the Final Review price check switched on, and the costing map with the
      // synthetic floor and target rows. Global app settings, so it runs after every other project and
      // puts each back.
      name: 'fb54-settings',
      testMatch: ['fb54.spec.ts'],
      dependencies: [
        'shell',
        'mobile',
        'fb36',
        'fb37-settings',
        'fb38-flags',
        'fb42-settings',
        'fb47-reminders',
        'fb52-55',
        'fb58-63-settings',
        'fb56-settings',
      ],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-60 (Dec 10 feedback): the like-item finder with the Salesforce product search switched on (the
      // fake reader). A global app setting, so it runs after every other project and switches it off again.
      name: 'fb60-settings',
      testMatch: ['fb60.spec.ts'],
      dependencies: [
        'shell',
        'mobile',
        'fb36',
        'fb37-settings',
        'fb38-flags',
        'fb42-settings',
        'fb47-reminders',
        'fb52-55',
        'fb58-63-settings',
        'fb56-settings',
        'fb54-settings',
      ],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      // FB-57 (N1210-19): the time budget switched on. A global app setting, so it runs after every other
      // project and puts it back.
      name: 'fb57-settings',
      testMatch: ['fb57.spec.ts'],
      dependencies: [
        'shell',
        'mobile',
        'fb36',
        'fb37-settings',
        'fb38-flags',
        'fb42-settings',
        'fb47-reminders',
        'fb52-55',
        'fb58-63-settings',
        'fb56-settings',
        'fb54-settings',
        'fb60-settings',
      ],
      use: { ...devices['Desktop Chrome'], baseURL: webURL },
    },
    {
      name: 'mobile',
      dependencies: ['legal-stage-setup'],
      testMatch: [
        'mobile.spec.ts',
        'final-review.spec.ts',
        'final-review-unblock.spec.ts',
        'dashboards.mobile.spec.ts',
      ],
      // 390 × 844 (iPhone 12–14 class) on Chromium.
      use: {
        ...devices['Desktop Chrome'],
        baseURL: webURL,
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      command: 'node ../../api/dist/server.js',
      url: `${smokeURL}/api/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        NODE_ENV: 'production',
        PORT: String(smokePort),
        DATABASE_URL: databaseUrl,
        // Placeholder Entra values: the smoke covers the signed-out experience only. MSAL never
        // contacts Entra until the user clicks "Sign in".
        AUTH_MODE: 'entra',
        ENTRA_TENANT_ID: '00000000-0000-0000-0000-000000000000',
        ENTRA_API_AUDIENCE: 'api://quoteflow-e2e',
        ENTRA_SPA_CLIENT_ID: '00000000-0000-0000-0000-0000000000e2',
        APP_BASE_URL: smokeURL,
        // As the Azure test environment: the TEST banner, and Graph mail behind the guard.
        APP_ENVIRONMENT: 'test',
        GIT_SHA: process.env.GIT_SHA ?? 'e2e',
        LOG_LEVEL: 'warn',
        // Production refuses the local store; signed-out smoke never touches files.
        FILESTORE_MODE: 'blob',
        BLOB_ACCOUNT_URL: 'https://ccqe2e.blob.core.windows.net',
        BLOB_CONTAINER: 'e2e',
        // Production sends mail through Graph only. Signed-out smoke queues no email, so nothing is sent.
        MAIL_MODE: 'graph',
      },
    },
    {
      command: 'node ../../api/dist/server.js',
      url: `http://localhost:${devApiPort}/api/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        NODE_ENV: 'test',
        PORT: String(devApiPort),
        DATABASE_URL: databaseUrl,
        AUTH_MODE: 'dev',
        APP_BASE_URL: webURL,
        GIT_SHA: process.env.GIT_SHA ?? 'e2e',
        RATE_LIMIT_MAX: '100000',
        // B-16: uploads land in a git-ignored folder at the repo root.
        FILESTORE_MODE: 'local',
        FILESTORE_LOCAL_DIR: e2eFilesDir,
        // FB-29: the fake Salesforce writer (nothing leaves the process); its first update per
        // opportunity is refused so fb29.spec.ts can retry a failed write; the worker runs every 2 s.
        SF_WRITE_MODE: 'fake',
        SF_WRITE_FAKE_FAIL_FIRST: '1',
        SF_WRITE_INTERVAL_SECONDS: '2',
        // FB-47: the stalled-item reminder job checks every 2 s (it stays off until fb47.spec.ts turns
        // it on, and runs at most once a day per process).
        STALLED_REMINDER_CHECK_SECONDS: '2',
        // A retry gets a run of its own: every check, not once a day (refused in production).
        STALLED_REMINDER_EVERY_CHECK: 'true',
      },
    },
    {
      command: `pnpm exec vite preview --port ${webPort} --strictPort`,
      cwd: '..',
      url: webURL,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: { VITE_API_PROXY_TARGET: `http://localhost:${devApiPort}` },
    },
  ],
});
