import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import postgres from 'postgres';

import { seriousViolations } from './axe';
import { as, ok } from './customer-decision';
import { signInAs } from './personas';
import { freeOpportunities, submitQuote } from './quotes';

// FB-47 (N1208-07; provisional, switched off): a reminder for a stalled quote reaches the bell of whoever
// has the move. The job runs in the dev API process (STALLED_REMINDER_CHECK_SECONDS = 2 in the Playwright
// config) once a day per process, so this spec switches it on with the hour at 0 and waits for it.
//
// A quote is never a business day old in an e2e run, so the spec moves one quote's start in its stage
// back ten days in the database (the only write it makes outside the API). The settings are global, so it
// runs in its own Playwright project after every other one and puts each back when it ends.

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const THEMES = ['light', 'dark'] as const;
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://ccq:ccq@localhost:5432/ccq';

const SEEDS: Record<string, unknown> = {
  stalled_reminder_after_days: {
    INTAKE: 2,
    ENG_REVIEW: 7,
    QUOTING: 5,
    FINAL_REVIEW: 3,
    CUSTOMER_DECISION: 10,
    COMMIT_HANDOFF: 10,
  },
  stalled_reminder_hour_central: 6,
  stalled_reminders_enabled: false,
};

async function setSetting(request: APIRequestContext, key: string, value: unknown) {
  const res = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const list = (await res.json()) as
    { items?: { key: string; version: number }[] } | { key: string; version: number }[];
  const rows = Array.isArray(list) ? list : (list.items ?? []);
  const row = rows.find((s) => s.key === key);
  expect(row, key).toBeDefined();
  await ok(
    request.patch(`/api/v1/admin/config/settings/${key}`, {
      headers: as('admin'),
      data: { version: row!.version, changeReason: 'FB-47 e2e', value },
    }),
  );
}

async function open(browser: Browser, persona: string, theme: 'light' | 'dark'): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInAs(page, persona, theme);
  return page;
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.afterAll(async ({ request }) => {
  for (const [key, value] of Object.entries(SEEDS)) await setSetting(request, key, value);
});

test('switched on, a stalled quote’s reminder reaches the bell of whoever has the move', async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  // The sales leader decides G1: a submitted quote waits on them.
  await request.get('/api/v1/me', { headers: as('sales-leader') });
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
  );
  const sql = postgres(DATABASE_URL, { max: 1 });
  try {
    await sql`
      update stage_history set entered_at = now() - interval '10 days'
      where exited_at is null and quote_id = (select id from quote where quote_number = ${qn})`;
  } finally {
    await sql.end();
  }

  // Only Intake is reminded about here (one business day), from midnight; then the switch.
  await setSetting(request, 'stalled_reminder_after_days', { INTAKE: 1 });
  await setSetting(request, 'stalled_reminder_hour_central', 0);
  await setSetting(request, 'stalled_reminders_enabled', true);

  const title = new RegExp(`^${qn} has been with you for \\d+ business days: qualify quote\\.$`);
  await expect
    .poll(
      async () => {
        const res = await request.get('/api/v1/notifications?limit=50', {
          headers: as('sales-leader'),
        });
        const body = (await res.json()) as { items: { title: string; type: string }[] };
        return body.items.filter((n) => n.type === 'quote.stalled_reminder' && title.test(n.title))
          .length;
      },
      { timeout: 30_000, intervals: [1_000] },
    )
    .toBe(1);

  for (const theme of THEMES) {
    for (const size of [LAPTOP, PHONE]) {
      const page = await open(browser, 'sales-leader', theme);
      await page.setViewportSize(size);
      await page.goto('/');
      const bell = page.getByTestId('notification-bell');
      await expect(bell).toHaveAccessibleName(/unread/);
      await bell.click();
      const item = page
        .getByTestId('notification-list')
        .getByRole('link', { name: new RegExp(`${qn} has been with you for`) });
      await expect(item).toBeVisible();
      expect(await sideways(page), `sideways ${theme} ${size.width}`).toBeLessThanOrEqual(0);
      expect(await seriousViolations(page), `axe ${theme} ${size.width}`).toEqual([]);
      if (theme === 'dark' && size === PHONE) {
        // It opens the quote (on the reader's own tab, where the next step is).
        await item.click();
        await expect(page).toHaveURL(new RegExp(`/quotes/${qn}`));
      }
      await page.context().close();
    }
  }
});
