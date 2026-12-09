import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, centralToday, ok, quoteInCustomerDecision } from './customer-decision';
import { signInAs } from './personas';
import { toastMessage } from './toast';

// FB-36 (Dec 1 QuoteFlow Sync up; N1201-11, N1201-12, N1201-05; provisional): who receives an award.
//
// With both switches on: the KAM records the award; the NPI hand-off lead assigns an NPI project
// engineer (post-award), which accepts the hand-off; the KAM then advances G6 and the quote closes Won;
// a CSR lead assigns a CSR; the CSR sees the quote. With both off the card is as before (outcome.spec.ts
// runs the old path unchanged).
//
// The switches are global app settings, so this spec runs in its own Playwright project after the others
// (playwright.config.ts) and turns them off again when it ends.

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * Open a page with a full load. The same address with `#handoff` again is only a hash change in the
 * browser (no reload), so the persona or theme a test just set would not apply.
 */
async function open(page: Page, url: string) {
  await page.goto('about:blank');
  await page.goto(url);
}

const SWITCHES = ['handoff_npi_assignment_enabled', 'handoff_csr_assignment_enabled'] as const;

async function setSwitches(request: APIRequestContext, value: boolean) {
  const res = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const list = (await res.json()) as
    { items?: { key: string; version: number }[] } | { key: string; version: number }[];
  const rows = Array.isArray(list) ? list : (list.items ?? []);
  for (const key of SWITCHES) {
    const row = rows.find((s) => s.key === key);
    expect(row, key).toBeDefined();
    await ok(
      request.patch(`/api/v1/admin/config/settings/${key}`, {
        headers: as('admin'),
        data: { version: row!.version, changeReason: 'FB-36 e2e', value },
      }),
    );
  }
}

const meId = async (request: APIRequestContext, persona: string) =>
  (
    (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
      user: { id: string; displayName: string };
    }
  ).user;

async function awardedQuote(request: APIRequestContext): Promise<string> {
  const engineer = await meId(request, 'engineer');
  const pricing = await meId(request, 'pricing');
  const qn = await quoteInCustomerDecision(request, engineer.id, pricing.id);
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G5/decisions`, {
      headers: as('kam'),
      data: { outcomeKey: 'awarded', reasonCode: 'po', acceptedAt: centralToday() },
    }),
    201,
  );
  return qn;
}

/** The hand-off card at 1366 × 768 and 390 px, light and dark: no sideways scroll, axe clean. */
async function checkLayouts(page: Page, persona: string, url: string) {
  for (const theme of ['light', 'dark'] as const) {
    await signInAs(page, persona, theme);
    for (const size of [LAPTOP, PHONE]) {
      await page.setViewportSize(size);
      await open(page, url);
      await expect(page.getByTestId('handoff-card')).toBeVisible();
      const where = `${persona} ${theme} ${size.width}`;
      expect(await sideways(page), where).toBeLessThanOrEqual(0);
      expect(await seriousViolations(page), where).toEqual([]);
    }
  }
  await page.setViewportSize(LAPTOP);
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async ({ request }) => {
  await setSwitches(request, false);
});

test('with both switches off the hand-off card is as before', async ({ page, request }) => {
  test.setTimeout(120_000);
  await setSwitches(request, false);
  const qn = await awardedQuote(request);
  await signInAs(page, 'kam');
  await open(page, `/quotes/${qn}?tab=overview#handoff`);
  const card = page.getByTestId('handoff-card');
  await expect(card.getByLabel('Receiving contact', { exact: true })).toBeVisible();
  await expect(card.getByRole('checkbox', { name: /Hand-off accepted/ })).toBeVisible();
  await expect(card.getByTestId('handoff-npi')).toHaveCount(0);
  await expect(card.getByTestId('handoff-csr')).toHaveCount(0);
  await expect(page.getByTestId('quote-next-step')).toHaveAttribute('data-waiting-on', 'kam');
});

test('the NPI hand-off lead assigns an NPI project engineer, the KAM closes Won, a CSR lead assigns a CSR', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  // A user row exists from the first sign-in, and the pickers list only those.
  const engineer = await meId(request, 'post-award');
  const csr = await meId(request, 'csr');
  for (const p of ['kam', 'npi-lead', 'csr-lead']) await meId(request, p);
  await setSwitches(request, true);
  const qn = await awardedQuote(request);
  const url = `/quotes/${qn}?tab=overview#handoff`;

  // ── The KAM: the acceptance controls are gone; the quote waits on the NPI hand-off lead ──
  await signInAs(page, 'kam');
  await open(page, url);
  let card = page.getByTestId('handoff-card');
  await expect(card.getByTestId('handoff-npi-status')).toHaveText(
    'Waiting for the NPI hand-off lead to assign an NPI project engineer.',
  );
  await expect(card.getByRole('checkbox', { name: /Hand-off accepted/ })).toHaveCount(0);
  await expect(card.getByLabel('Receiving contact', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('quote-next-step')).toContainText(
    'Waiting on: the NPI hand-off lead. Next: assign an NPI project engineer (post-award).',
  );
  // The rest of the card still saves.
  await card.getByLabel('CER status').selectOption({ label: 'Not required' });
  await card.getByRole('button', { name: 'Save hand-off' }).click();
  await expect(page.getByText('Hand-off saved')).toBeVisible();

  // ── The NPI hand-off lead assigns ──
  await checkLayouts(page, 'npi-lead', url);
  await signInAs(page, 'npi-lead');
  await open(page, url);
  await expect(page.getByTestId('quote-next-step')).toHaveAttribute('data-your-move', 'true');
  card = page.getByTestId('handoff-card');
  const npi = card.getByTestId('handoff-npi');
  await npi
    .getByLabel('Assign an NPI project engineer')
    .selectOption({ label: engineer.displayName });
  await npi.getByRole('button', { name: 'Assign' }).click();
  // The toast: the timeline's "NPI project engineer assigned: <name>" entry can match the words too.
  await expect(toastMessage(page, 'NPI project engineer assigned')).toBeVisible();
  await expect(page.getByTestId('handoff-card').getByTestId('handoff-npi-status')).toContainText(
    `NPI project engineer ${engineer.displayName}`,
  );
  await expect(page.getByTestId('handoff-card').getByTestId('handoff-npi-status')).toContainText(
    'Accepted',
  );

  // ── The KAM advances G6: the quote closes Won with nobody ticking the old box ──
  await signInAs(page, 'kam');
  await open(page, url);
  await expect(page.getByTestId('quote-next-step')).toHaveAttribute('data-waiting-on', 'kam');
  await page.getByRole('button', { name: 'Commit and hand off' }).click();
  const g6 = page.getByRole('dialog');
  await g6.getByRole('radio', { name: 'Advance (close Won)' }).check();
  await expect(g6.getByTestId('completeness')).toContainText('Nothing missing');
  await g6.getByLabel(/^Reason/).selectOption({ label: 'Purchase order (PO)' });
  await g6.getByRole('button', { name: 'Record decision' }).click();
  await expect(g6).toHaveCount(0);
  await expect(page.getByTestId('closure-card')).toContainText('Closed: Closed – Won');

  // ── A CSR lead assigns the CSR (on the Closed – Won quote) ──
  await checkLayouts(page, 'csr-lead', url);
  await signInAs(page, 'csr-lead');
  await open(page, url);
  const csrBlock = page.getByTestId('handoff-card').getByTestId('handoff-csr');
  await expect(csrBlock.getByTestId('handoff-csr-status')).toHaveText('CSR: not assigned yet');
  await csrBlock.getByLabel('Assign a CSR').selectOption({ label: csr.displayName });
  await csrBlock.getByRole('button', { name: 'Assign' }).click();
  // The toast, not the words: the timeline's "CSR assigned: <name>" entry matches them too.
  await expect(toastMessage(page, 'CSR assigned')).toBeVisible();

  // ── The CSR sees the quote and that it is theirs ──
  await signInAs(page, 'csr');
  await open(page, url);
  await expect(page.getByTestId('handoff-card').getByTestId('handoff-csr-status')).toContainText(
    `CSR: ${csr.displayName}`,
  );
  await expect(page.getByTestId('handoff-card').getByTestId('handoff-csr-assign')).toHaveCount(0);
  expect(await seriousViolations(page)).toEqual([]);
});
