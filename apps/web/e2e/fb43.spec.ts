import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { SYNTHETIC_XLSX } from './models';
import { signInAs } from './personas';
import { DEV_USER_HEADER, freeOpportunities, isoDaysFromNow, pickFirstFree } from './quotes';

// FB-43 (N1204-17 to N1204-21): multi-item engineering.
// - A KAM submits a two-item intake with one drawing for the quote: no "Drawings for" picker, and the
//   drawing counts for both items.
// - An engineer types on item 1, switches to item 2 and back: nothing is asked, the values are still
//   there, and the switcher marks item 1 "Unsaved". Leaving the page asks first and names the item.
// - On item 2 the engineer copies plant, machine type and machine platform from item 1, then saves.
// - The equipment BOM is asked for once for the quote, and one upload clears it.
// Synthetic data only (SF_MODE=fake).

const as = (persona: string) => ({ [DEV_USER_HEADER]: persona });
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n', 'latin1');

/** Whether the opportunity has an account and at least two Salesforce product specifications. */
async function twoProducts(request: APIRequestContext, id: string) {
  const res = await request.get(`/api/v1/salesforce/opportunities/${id}`, { headers: as('kam') });
  const body = (await res.json()) as {
    opportunity: { name: string; accountId: string | null };
    productSpecs: unknown[];
  };
  return body.productSpecs.length >= 2 && body.opportunity.accountId
    ? { id, name: body.opportunity.name }
    : null;
}

/**
 * Opportunities with two Salesforce products for the intake. The specs share a fixed pool of 87 open
 * synthetic opportunities and a full run uses nearly all of them, so this spec starts a **separate
 * quote** on one that already has a quote (`opportunity_active_quotes` is seeded `warn`), and takes a
 * free one only when no such opportunity is found (an early or single-spec run).
 */
async function opportunitiesWithTwoProducts(request: APIRequestContext) {
  const taken: { id: string; name: string }[] = [];
  for (const q of ['Bottle', 'Jar', 'Container', '16oz', '24oz', '32oz', '8oz']) {
    const res = await request.get(
      `/api/v1/salesforce/opportunities?q=${q}&mine=false&openOnly=true&limit=50`,
      { headers: as('kam') },
    );
    const { items } = (await res.json()) as {
      items: { id: string; accountId: string | null; activeQuote: unknown }[];
    };
    for (const o of items) {
      if (!o.activeQuote || !o.accountId || taken.some((t) => t.id === o.id)) continue;
      const found = await twoProducts(request, o.id);
      if (found) taken.push(found);
      if (taken.length === 5) return { separate: true, candidates: taken };
    }
  }
  if (taken.length > 0) return { separate: true, candidates: taken };
  const free: { id: string; name: string }[] = [];
  for (const id of await freeOpportunities(request, 40)) {
    const found = await twoProducts(request, id);
    if (found) free.push(found);
    if (free.length === 5) break;
  }
  expect(free.length, 'an opportunity with two Salesforce products').toBeGreaterThan(0);
  return { separate: false, candidates: free };
}

/** In the intake picker, starts a separate quote on the first candidate that offers one (step 2). */
async function pickSeparate(page: Page, candidates: readonly { id: string; name: string }[]) {
  await page.getByRole('button', { name: 'All', exact: true }).click();
  for (const { id, name } of candidates) {
    await page.getByLabel('Find the Salesforce opportunity').fill(name);
    const card = page.locator(`[data-testid="opportunity-card"][data-opportunity-id="${id}"]`);
    await expect(card).toBeVisible({ timeout: 15_000 });
    const start = card.getByRole('button', { name: /^Start a separate quote/ });
    if (!(await start.isVisible())) continue;
    await start.click();
    await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '2');
    return id;
  }
  return null;
}

async function selectIfEmpty(page: Page, id: string, label: string) {
  const select = page.locator(`select#${id}`);
  if (!(await select.inputValue())) await select.selectOption({ label });
}

/** The open item's fields. `height` blank leaves the minimum spec short: only a drawing makes up for it. */
async function fillItem(page: Page, name: string, size: string, height: string) {
  const fields = page.getByTestId('item-fields');
  await fields.locator('#intake-label').fill(name);
  await page.locator('#intake-product-family').selectOption({ label: 'Bottle' });
  await page.locator('#intake-container-size').fill(size);
  await selectIfEmpty(page, 'intake-resin', 'HDPE');
  await page.locator('#intake-color-type').selectOption({ label: 'Natural' });
  await selectIfEmpty(page, 'intake-neck-diameter', '38 mm');
  await selectIfEmpty(page, 'intake-neck-finish-type', '400');
  for (const [id, v] of [
    ['intake-height-mm', height],
    ['intake-width-or-diameter-mm', '65'],
    ['intake-depth-mm', '65'],
    ['intake-gram-weight-g', '24'],
  ] as const) {
    await page.locator(`#${id}`).fill(v);
  }
  const volume = page.locator('input#intake-est-annual-volume');
  if (!(await volume.inputValue())) await volume.fill('640000');
  await page.locator('#intake-product-needed-by').fill(isoDaysFromNow(120));
}

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

/** Light and dark, 1366 × 768 and 390 px: nothing scrolls sideways; then axe at 1366 (both themes). */
async function checkScreens(page: Page, what: string) {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [
      { width: 1366, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page), `${what} ${theme} ${size.width}`).toBe(true);
    }
    await page.setViewportSize({ width: 1366, height: 768 });
    expect(await seriousViolations(page), `${what} ${theme}`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test('FB-43: one drawing for a two-item quote; switching items keeps typed values; copy from item 1; one BOM', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);

  // ── N1204-17: a KAM submits a two-item intake with one drawing, and no item picker ──
  const { separate, candidates } = await opportunitiesWithTwoProducts(request);
  await signInAs(page, 'kam');
  await page.goto('/intake/new');
  expect(
    separate ? await pickSeparate(page, candidates) : await pickFirstFree(page, candidates),
    'an opportunity with two products',
  ).not.toBeNull();
  for (const part of ['city', 'state']) {
    const input = page.locator(`#intake-ship-to-${part}`);
    if ((await input.isVisible()) && !(await input.inputValue())) {
      await input.fill(part === 'city' ? 'St. Louis' : 'MO');
    }
  }
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '3');
  await page.locator('#intake-market').selectOption({ label: 'Food' });
  await page.locator('#intake-sub-market').selectOption({ label: 'Snacks & Confections' });
  await page.locator('#intake-quote-needed-by').fill(isoDaysFromNow(30));
  const list = page.getByTestId('items-list');
  await expect(list.getByTestId('item-row')).toHaveCount(1);
  // Both items without a height: the minimum spec is short on each, so each needs the drawing.
  await fillItem(page, '16 oz bottle', '16 oz', '');
  await page.getByTestId('add-from-salesforce').click();
  await expect(list.getByTestId('item-row')).toHaveCount(2);
  await fillItem(page, '24 oz bottle', '24 oz', '');
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '4');

  // A separate quote on an opportunity that has one: the KAM confirms it (FB-19).
  if (separate) await page.getByTestId('separate-quote-confirm').check();
  // One drawings area: no "Drawings for" picker.
  await expect(page.getByTestId('drawing-item-picker')).toHaveCount(0);
  await expect(page.getByLabel('Drawings for')).toHaveCount(0);
  await page.getByTestId('attachments').getByTestId('attachment-input').setInputFiles({
    name: 'Two-item bottle drawing.synthetic.pdf',
    mimeType: 'application/pdf',
    buffer: PDF,
  });
  const row = page.getByTestId('attachment-row').filter({ hasText: 'Two-item bottle drawing' });
  await expect(row).toBeVisible();
  // The quote's drawing names no item, and counts for both: nothing blocks the submit.
  await expect(row.getByTestId('attachment-item')).toHaveCount(0);
  await expect(page.locator('#intake-drawing-status')).toHaveValue('HAVE_DRAWING');
  await expect(page.getByTestId('blocking-list')).toHaveCount(0);
  await checkScreens(page, 'intake review');
  await page.getByRole('button', { name: 'Submit to CCQ' }).click();
  const qn = (await page.getByTestId('quote-number').textContent())!.trim();
  expect(qn).toMatch(/^CCQ-\d{4}-\d{5}$/);

  // Engineering: G1, assignment and acceptance through the API.
  const ok = async (res: Awaited<ReturnType<APIRequestContext['post']>>) =>
    expect(res.ok(), await res.text()).toBe(true);
  await ok(
    await request.post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      headers: as('sales-leader'),
      data: { outcomeKey: 'advance' },
    }),
  );
  const engineer = (
    (await (await request.get('/api/v1/me', { headers: as('engineer') })).json()) as {
      user: { id: string };
    }
  ).user.id;
  await ok(
    await request.post(`/api/v1/quotes/${qn}/assignment`, {
      headers: as('eng-lead'),
      data: { engineerId: engineer },
    }),
  );
  await ok(
    await request.post(`/api/v1/quotes/${qn}/eng-review/accept`, { headers: as('engineer') }),
  );

  // ── N1204-19: switching items keeps what was typed, marked unsaved; nothing is asked ──
  const eng = await page.context().newPage();
  const dialogs: string[] = [];
  eng.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await signInAs(eng, 'engineer');
  await eng.goto(`/quotes/${qn}?tab=engineering`);
  const tab = eng.getByTestId('engineering-tab');
  const switcher = tab.getByTestId('item-switcher');
  const tabs = switcher.getByTestId('item-tab');
  await expect(tabs).toHaveCount(2);
  const form = tab.getByTestId('solution-form');
  // FB-45 (N1208-01): the budgetary capital estimate is the item's cost lines, saved on the tooling card.
  const saveUnitMold = async (amount: string) => {
    const tooling = tab.getByTestId('tooling-card');
    await tooling.getByTestId('cost-amount-unit_mold').fill(amount);
    await tooling.getByRole('button', { name: 'Save tooling and start-up' }).click();
    await expect(tooling.getByTestId('budgetary-capital-value')).toHaveText(
      `$${Number(amount).toLocaleString('en-US')}.00`,
    );
  };
  await form.getByLabel('Plant / site').selectOption({ label: 'Aurora' });
  await form.getByLabel('Process & machine type').selectOption({ label: 'EBM' });
  await form.getByLabel('Machine platform').fill('Synthetic EBM-12');
  await form.getByLabel('Cavitation').fill('8');
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'true');
  expect(dialogs, 'no question on a switch').toEqual([]);
  // Item 1 is marked unsaved, in words a screen reader reads too; item 2 is not.
  await expect(tabs.nth(0).getByTestId('item-unsaved')).toContainText('Unsaved');
  await expect(tabs.nth(1).getByTestId('item-unsaved')).toHaveCount(0);
  await expect(form.getByLabel('Machine platform')).toHaveValue('');
  // Leaving the page asks first, and names the item with unsaved changes.
  await eng.getByRole('link', { name: 'Command Center' }).first().click();
  await expect.poll(() => dialogs.length).toBe(1);
  expect(dialogs[0]).toContain('Item 1 (16 oz bottle)');
  expect(dialogs[0]).toContain('Leave without saving?');
  await expect(eng).toHaveURL(new RegExp(`/quotes/${qn}`));
  // Back on item 1: the typed values are still there.
  await tabs.nth(0).click();
  await expect(form.getByLabel('Machine platform')).toHaveValue('Synthetic EBM-12');
  await expect(form.getByLabel('Cavitation')).toHaveValue('8');
  await checkScreens(eng, 'engineering, item 1 unsaved');
  // Saved on its own card: the mark goes.
  await form.getByLabel('Cycle time (s)').fill('14.5');
  await form.getByRole('button', { name: 'Save solution' }).click();
  await expect(eng.getByText('Solution saved')).toBeVisible();
  await expect(tabs.nth(0).getByTestId('item-unsaved')).toHaveCount(0);
  // FB-45: item 1's capital comes from its cost lines.
  await saveUnitMold('250000');

  // ── N1204-20: "Copy from Item 1" on item 2 fills the form; the engineer saves ──
  await tabs.nth(1).click();
  await expect(form.getByLabel('Machine platform')).toHaveValue('');
  await expect(tab.getByTestId('copy-from-item-pick')).toHaveCount(0); // two items: no pick
  await tab.getByTestId('copy-from-item-button').click();
  await expect(tab.getByTestId('copy-from-item-status')).toContainText('from Item 1');
  await expect(tab.getByTestId('copy-from-item-status')).toContainText('Not saved yet');
  await expect(form.getByLabel('Machine platform')).toHaveValue('Synthetic EBM-12');
  await expect(form.getByLabel('Plant / site').locator('option:checked')).toHaveText('Aurora');
  await expect(form.getByLabel('Process & machine type').locator('option:checked')).toHaveText(
    'EBM',
  );
  // Only the listed fields: the cavitation is still item 2's own (blank).
  await expect(form.getByLabel('Cavitation')).toHaveValue('');
  await expect(tabs.nth(1).getByTestId('item-unsaved')).toContainText('Unsaved');
  await form.getByLabel('Cavitation').fill('6');
  await form.getByLabel('Cycle time (s)').fill('12');
  await form.getByRole('button', { name: 'Save solution' }).click();
  await expect(tabs.nth(1).getByTestId('item-unsaved')).toHaveCount(0);
  await saveUnitMold('180000');
  await expect(form.getByLabel('Machine platform')).toHaveValue('Synthetic EBM-12');
  expect(dialogs).toHaveLength(1);

  // ── N1204-18: capital on both items, one BOM line for the quote; one upload clears it ──
  const needed = tab.getByTestId('lead-review-needed').first();
  await expect(needed).toBeVisible();
  const bomLines = needed.getByRole('listitem').filter({ hasText: 'equipment BOM' });
  await expect(bomLines).toHaveCount(1);
  await expect(bomLines.first()).not.toContainText(/^Item/);
  const bom = tab.getByTestId('equipment-bom');
  await expect(bom).toContainText('One BOM covers every item on the quote.');
  await checkScreens(eng, 'engineering, BOM needed once');
  await bom.getByTestId('upload-equipment_bom').setInputFiles({
    name: 'CSR BOM one-pager.synthetic.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: SYNTHETIC_XLSX,
  });
  await expect(eng.getByText('Equipment BOM version 1 uploaded')).toBeVisible();
  await expect(tab.getByText(/equipment BOM uploaded on the Engineering tab/)).toHaveCount(0);
  // The other item reads the same: the one BOM covers it.
  await tabs.nth(0).click();
  await expect(tab.getByText(/equipment BOM uploaded on the Engineering tab/)).toHaveCount(0);
});
