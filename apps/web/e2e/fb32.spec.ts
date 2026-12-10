import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, ok } from './customer-decision';
import { signInAs } from './personas';
import { asKam, freeOpportunities, isoDaysFromNow, pickFirstFree } from './quotes';

// FB-32 (N19-04, Sarah Brennan): less double entry. Item 1's name comes from the opportunity's first
// product specification and says so; the "Salesforce says X, Use this" hint under Color exists only while
// the setting `intake_sf_suggestions_enabled` is on (seeded off) and only for an exact list entry. Checked at
// 1366 × 768 and 390 px, light and dark, axe. Synthetic data only (SF_MODE=fake). Nothing is written to Salesforce.

const KEY = 'intake_sf_suggestions_enabled';
const WHY = 'FB-32 e2e';

interface Spec {
  name: string | null;
  color: string | null;
  capacity: string | null;
}

/** A free opportunity whose first product specification satisfies `want`, with that specification. */
async function opportunityWith(
  request: APIRequestContext,
  want: (spec: Spec) => boolean,
): Promise<{ id: string; name: string; spec: Spec }> {
  for (const id of await freeOpportunities(request, 40)) {
    const res = await request.get(`/api/v1/salesforce/opportunities/${id}`, { headers: asKam });
    expect(res.ok(), await res.text()).toBe(true);
    const body = (await res.json()) as {
      opportunity: { name: string };
      productSpecs: Spec[];
    };
    const spec = body.productSpecs[0];
    if (spec && want(spec)) return { id, name: body.opportunity.name, spec };
  }
  throw new Error('no free synthetic opportunity has a matching product specification');
}

async function setSuggestions(request: APIRequestContext, on: boolean) {
  const list = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const row = (
    (await list.json()) as { items: { key: string; version: number; value: unknown }[] }
  ).items.find((s) => s.key === KEY)!;
  expect(row, `${KEY} is seeded`).toBeTruthy();
  if (row.value === on) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${KEY}`, {
      headers: as('admin'),
      data: { version: row.version, changeReason: WHY, value: on },
    }),
  );
}

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

/** Step 2 to step 3: the destination's city and state when Salesforce left them blank. */
async function toStep3(page: Page) {
  for (const part of ['city', 'state']) {
    const input = page.locator(`#intake-ship-to-${part}`);
    if ((await input.isVisible()) && !(await input.inputValue())) {
      await input.fill(part === 'city' ? 'St. Louis' : 'MO');
    }
  }
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '3');
  await page.locator('#intake-quote-needed-by').fill(isoDaysFromNow(30));
}

async function discard(page: Page) {
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
  await expect(page).not.toHaveURL(/draft=/);
}

/** Both widths and both themes: nothing scrolls sideways; axe clean in each theme. */
async function checkLayouts(page: Page, where: string) {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [
      { width: 390, height: 844 },
      { width: 1366, height: 768 },
    ]) {
      await page.setViewportSize(size);
      expect(await noSideScroll(page), `${where} ${theme} ${size.width}`).toBe(true);
    }
    expect(await seriousViolations(page), `${where} ${theme}`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null });
}

test.describe.configure({ mode: 'serial' });

test.afterAll(async ({ request }) => {
  await setSuggestions(request, false);
});

test("item 1's name comes from the product specification, says so, and can be changed or restored", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await setSuggestions(request, false);
  // UAT KAM-03 / KAM-23: a specification Name that is a Salesforce auto-number (the synthetic
  // "PS-000001", the org's "OPS-0000029608") is no name, so the capacity names the item.
  const picked = await opportunityWith(request, (s) => Boolean(s.capacity?.trim()));
  const sfName =
    picked.spec.name?.trim() && !/^[A-Z]{2,6}-\d{6,}$/i.test(picked.spec.name.trim())
      ? picked.spec.name.trim()
      : picked.spec.capacity!.trim();
  await signInAs(page, 'kam');
  await page.goto('/intake/new');
  expect(await pickFirstFree(page, [picked]), 'the opportunity was free').toBe(picked.id);
  await toStep3(page);

  const label = page.getByTestId('item-fields').locator('#intake-label');
  await expect(label).toHaveValue(sfName);
  const note = page.getByTestId('sf-label');
  await expect(note).toContainText('from Salesforce');
  await expect(note).toContainText('Change it here if it is wrong');
  await expect(page.getByTestId('item-heading')).toContainText(sfName);

  // The hints are off by default: nothing under Color says what Salesforce holds.
  await expect(page.getByTestId('sf-color-suggestion')).toHaveCount(0);

  // The KAM's own name wins, and the way back is offered.
  await label.fill('My 16 oz bottle');
  await expect(note).toContainText(`Salesforce has “${sfName}”.`);
  await page.getByRole('button', { name: 'Use the Salesforce value' }).first().click();
  await expect(label).toHaveValue(sfName);

  await checkLayouts(page, "item 1's name");
  await discard(page);
});

// FB-48 (N1209-02): the colour list is In-house colour and Custom colour, asked only once "Colour is added
// to the resin" is ticked. "Natural" is no longer a choice (and means no colorant), so Salesforce's
// "Natural" is not offered as a hint, ticked or not; the box stays as the KAM leaves it.
test('with the setting on, Salesforce\'s "Natural" (no longer a colour choice) gives no hint, ticked or not', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const picked = await opportunityWith(request, (s) => s.color === 'Natural');
  await setSuggestions(request, true);
  await signInAs(page, 'kam');
  await page.goto('/intake/new');
  expect(await pickFirstFree(page, [picked]), 'the opportunity was free').toBe(picked.id);
  await toStep3(page);

  const added = page.locator('#intake-color-added');
  await expect(added).not.toBeChecked();
  await expect(page.locator('#intake-color-type')).toHaveCount(0);
  await expect(page.getByTestId('sf-color-suggestion')).toHaveCount(0);

  await added.check();
  const color = page.locator('#intake-color-type');
  await expect(color).toHaveValue('');
  await expect(page.getByTestId('sf-color-suggestion')).toHaveCount(0);
  await checkLayouts(page, 'colour added, no hint');
  await discard(page);
  await setSuggestions(request, false);
});

/** FB-32's hint path, kept alive: an Admin adds a colour whose label is what Salesforce holds. */
async function colourEntry(
  request: APIRequestContext,
  code: string,
  label: string,
  active: boolean,
) {
  const find = async () =>
    (
      (await (
        await request.get('/api/v1/admin/config/value-lists', { headers: as('admin') })
      ).json()) as {
        items: { id: string; listKey: string; code: string; version: number; active: boolean }[];
      }
    ).items.find((e) => e.listKey === 'color_type' && e.code === code);
  const held = await find();
  if (!held && active) {
    await ok(
      request.post('/api/v1/admin/config/value-lists', {
        headers: as('admin'),
        data: { listKey: 'color_type', code, label, changeReason: 'FB-32 e2e' },
      }),
      201,
    );
    return;
  }
  if (held && held.active !== active) {
    await ok(
      request.patch(`/api/v1/admin/config/value-lists/${held.id}`, {
        headers: as('admin'),
        data: { version: held.version, changeReason: 'FB-32 e2e', active, confirmInUse: true },
      }),
    );
  }
}

test('a colour an Admin adds that Salesforce holds is a hint: "Use this" fills and tags it; the way back', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  // Since FB-48 the seeded colours are In-house colour and Custom colour, which no Salesforce colour
  // names. The path stays for any colour an Admin adds to the list: here "White", which Salesforce holds.
  const picked = await opportunityWith(request, (s) => s.color === 'White');
  await colourEntry(request, 'WHITE', 'White', true);
  await setSuggestions(request, true);
  try {
    await signInAs(page, 'kam');
    await page.goto('/intake/new');
    expect(await pickFirstFree(page, [picked]), 'the opportunity was free').toBe(picked.id);
    await toStep3(page);

    // Under a clear box nothing is offered; ticked, the hint says what Salesforce holds and fills nothing.
    await expect(page.getByTestId('sf-color-suggestion')).toHaveCount(0);
    await page.locator('#intake-color-added').check();
    const color = page.locator('#intake-color-type');
    await expect(color).toHaveValue('');
    const hint = page.getByTestId('sf-color-suggestion');
    await expect(hint).toContainText('Color in Salesforce says “White”.');
    await checkLayouts(page, 'colour hint');

    await hint.getByRole('button', { name: 'Use this' }).click();
    await expect(color).toHaveValue('WHITE');
    await expect(hint).toHaveCount(0);
    const note = page.getByTestId('sf-color');
    await expect(note).toContainText('from Salesforce');

    // It is an ordinary field after that: change it and the way back is offered.
    await color.selectOption({ label: 'Custom colour' });
    await expect(note).toContainText('Salesforce has White.');
    await page.getByRole('button', { name: 'Use the Salesforce value' }).last().click();
    await expect(color).toHaveValue('WHITE');
    await checkLayouts(page, 'colour from Salesforce');
    await discard(page);
  } finally {
    await setSuggestions(request, false);
    await colourEntry(request, 'WHITE', 'White', false);
  }
});

test('a color Salesforce holds that is not on the list is not offered', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const picked = await opportunityWith(request, (s) => s.color === 'Amber');
  await setSuggestions(request, true);
  await signInAs(page, 'kam');
  await page.goto('/intake/new');
  expect(await pickFirstFree(page, [picked])).toBe(picked.id);
  await toStep3(page);
  await expect(page.getByTestId('item-fields')).toBeVisible();
  await page.locator('#intake-color-added').check();
  await expect(page.getByTestId('sf-color-suggestion')).toHaveCount(0);
  await expect(page.locator('#intake-color-type')).toHaveValue('');
  await discard(page);
});
