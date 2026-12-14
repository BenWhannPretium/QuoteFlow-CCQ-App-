import { expect, test, type Browser, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as } from './customer-decision';
import { signInAs } from './personas';
import { freeOpportunities, submitQuote } from './quotes';
import { writeSetting } from './settings';

// FB-57 (N1210-19; provisional, switched off): the time budget line on the quote header and "I need more
// time". The switch is global, so this spec runs in its own Playwright project after every other one and
// puts it back when it ends. A submitted quote waits at G1: the sales leader has the move.

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const NARROW = { width: 320, height: 640 };
const THEMES = ['light', 'dark'] as const;

async function open(browser: Browser, persona: string, theme: 'light' | 'dark'): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInAs(page, persona, theme);
  return page;
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.afterAll(async ({ request }) => {
  await writeSetting(request, 'time_budget_enabled', false, 'FB-57 e2e');
});

test('switched on, the quote shows its time budget and the person with the move can ask for more time', async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  await request.get('/api/v1/me', { headers: as('sales-leader') });
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
  );

  // Off (the seed): nothing on the quote.
  {
    const page = await open(browser, 'sales-leader', 'light');
    await page.goto(`/quotes/${qn}`);
    await expect(page.getByTestId('quote-next-step')).toBeVisible();
    await expect(page.getByTestId('quote-time-budget')).toHaveCount(0);
    await page.context().close();
  }

  await writeSetting(request, 'time_budget_enabled', true, 'FB-57 e2e');

  for (const theme of THEMES) {
    for (const size of [LAPTOP, PHONE, NARROW]) {
      const page = await open(browser, 'sales-leader', theme);
      await page.setViewportSize(size);
      await page.goto(`/quotes/${qn}`);
      const line = page.getByTestId('quote-time-budget');
      await expect(line).toContainText('Needed by');
      await expect(line.getByRole('button', { name: 'I need more time' })).toBeVisible();
      expect(await sideways(page), `sideways ${theme} ${size.width}`).toBeLessThanOrEqual(0);
      expect(await seriousViolations(page), `axe ${theme} ${size.width}`).toEqual([]);
      if (size === NARROW) {
        // 320 px: the line wraps and the dialog fits, with no sideways scroll.
        await line.getByRole('button', { name: 'I need more time' }).click();
        await expect(page.getByRole('dialog', { name: 'I need more time' })).toBeVisible();
        expect(await sideways(page), `sideways dialog ${theme} 320`).toBeLessThanOrEqual(0);
        await page.keyboard.press('Escape');
      }
      if (theme === 'dark' && size === PHONE) {
        await line.getByRole('button', { name: 'I need more time' }).click();
        const dialog = page.getByRole('dialog', { name: 'I need more time' });
        await dialog.getByLabel('Because').selectOption({ label: 'Workload' });
        await dialog.getByLabel(/In a few words/).fill('Three quotes ahead of this one');
        expect(await seriousViolations(page), `axe dialog ${theme}`).toEqual([]);
        await dialog.getByRole('button', { name: 'Send' }).click();
        await expect(dialog).toBeHidden();
        await expect(page.getByTestId('quote-time-note')).toContainText(
          /asked for more time: Workload\./,
        );
      }
      await page.context().close();
    }
  }

  // The KAM reads it, read-only, and was told; the needed-by date is unchanged.
  const kam = await open(browser, 'kam', 'light');
  await kam.goto(`/quotes/${qn}`);
  await expect(kam.getByTestId('quote-time-note')).toContainText(/asked for more time: Workload\./);
  await expect(kam.getByRole('button', { name: 'I need more time' })).toHaveCount(0);
  await kam.context().close();
  const res = await request.get('/api/v1/notifications?limit=50', { headers: as('kam') });
  const body = (await res.json()) as { items: { title: string; type: string }[] };
  // In-app only (quote.time_note): the bell has it.
  expect(
    body.items.some(
      (n) =>
        n.type === 'quote.time_note' && n.title.startsWith(`${qn}: `) && /more time/.test(n.title),
    ),
  ).toBe(true);
});
