import { expect, test, type APIRequestContext } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, centralToday, ok, quoteInCustomerDecision } from './customer-decision';
import { signInAs } from './personas';
import { freeOpportunities, submitQuote } from './quotes';

// FB-04: the funding wording (F-022, V-055), the sales-leader-only priority override shown to
// Engineering (F-065, T-024) and the Salesforce link and reminder (F-076, T-035). The override
// lifecycle itself is in overrides.spec.ts; the scoring panel is in g1.spec.ts.
// FB-18 (W13-31): the link is on the Intake card too, and an Admin is told where to set the URL. Those
// checks live here because this spec is the one that changes the Salesforce URL setting.

const INSTANCE = 'https://pretium.lightning.force.com';

async function setInstanceUrl(request: APIRequestContext, value: string) {
  const list = (await (
    await request.get('/api/v1/admin/config/settings', { headers: as('admin') })
  ).json()) as { items?: { key: string; version: number }[] } | { key: string; version: number }[];
  const rows = Array.isArray(list) ? list : (list.items ?? []);
  const row = rows.find((s) => s.key === 'salesforce_instance_url')!;
  await ok(
    request.patch('/api/v1/admin/config/settings/salesforce_instance_url', {
      headers: as('admin'),
      data: { version: row.version, changeReason: 'FB-04 e2e', value },
    }),
  );
}

// FB-31 (N19-08) changed this: the four plain choices, each explained; $0 CER and Shared are no longer
// offered (an Admin can reactivate them). It checked "$0 CER is explained and Shared is offered".
test('the funding options: four plain choices, each explained', async ({ page, request }) => {
  const quoteNumber = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
  );
  // FB-08 (F-021): on the quote, tooling funding is Engineering's (the KAM answers it at intake).
  await signInAs(page, 'eng-lead');
  // FB-25 (N18-18): the terms have their own tab.
  await page.goto(`/quotes/${quoteNumber}?tab=commercial`);
  const select = page.getByLabel('Tooling funding model');
  await expect(select.locator('option')).toHaveText([
    'Not set',
    'Customer funded (amortized)',
    'Customer funded (lump sum)',
    'Pretium funded',
    'To be determined',
  ]);
  await page.getByTestId('funding-help').click();
  const help = page.getByRole('dialog');
  await expect(help).toContainText('The customer pays the tooling cost as a lump sum.');
  await expect(help).toContainText('finance reviews it before the offer goes out');
  await expect(help).toContainText('Pretium pays for the tooling and carries the cost.');
  await expect(help).toContainText('This must be answered before Final Review.');
  await expect(help).not.toContainText('$0 CER');
  expect(await seriousViolations(page)).toEqual([]);
});

test('Engineering sees why a sales leader changed the tier on the queue row', async ({
  page,
  request,
}) => {
  const quoteNumber = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
  );
  await ok(
    request.post(`/api/v1/quotes/${quoteNumber}/gates/G1/decisions`, {
      headers: as('sales-leader'),
      data: { outcomeKey: 'advance' },
    }),
    201,
  );
  const why = 'Customer line trial moved up; Sales leadership asked for this one first';
  const quote = (await (
    await request.get(`/api/v1/quotes/${quoteNumber}`, { headers: as('sales-leader') })
  ).json()) as { priority: { tier: string } };
  await ok(
    request.post(`/api/v1/quotes/${quoteNumber}/overrides`, {
      headers: as('sales-leader'),
      data: {
        field: 'priority_tier',
        requestedValue: quote.priority.tier === 'CRITICAL' ? 'HIGH' : 'CRITICAL',
        justification: why,
      },
    }),
    201,
  );

  await signInAs(page, 'eng-lead');
  await page.goto('/queue/engineering');
  const row = page.getByRole('row', { name: new RegExp(quoteNumber) });
  await expect(row.getByTestId('queue-priority-override')).toContainText(why);
  expect(await seriousViolations(page)).toEqual([]);

  // The priority panel on the quote's overview repeats it (UX-012: without ?tab= the engineering lead
  // opens a quote in Engineering on the Engineering tab).
  await page.goto(`/quotes/${quoteNumber}?tab=overview`);
  await expect(page.getByTestId('priority-override-note')).toContainText(why);
});

test('Salesforce: the quote links to its opportunity, and recording Awarded shows the reminder with the link', async ({
  browser,
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const id = async (persona: string) =>
    (
      (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
        user: { id: string };
      }
    ).user.id;
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing', 'approver']) {
    await request.get('/api/v1/me', { headers: as(p) });
  }
  const quoteNumber = await quoteInCustomerDecision(
    request,
    await id('engineer'),
    await id('pricing'),
  );
  const detail = (await (
    await request.get(`/api/v1/quotes/${quoteNumber}`, { headers: as('kam') })
  ).json()) as { sfOpportunityId: string; sfOpportunityUrl: string | null };
  expect(detail.sfOpportunityUrl).toBeNull();

  // Not set: the plain opportunity ID, no link.
  await signInAs(page, 'kam');
  await page.goto(`/quotes/${quoteNumber}`);
  await expect(page.getByTestId('sf-opportunity-plain')).toHaveText(detail.sfOpportunityId);
  await expect(page.getByTestId('open-in-salesforce')).toHaveCount(0);
  // FB-18 (W13-31): only an Admin, who can set the URL, is told where to set it.
  await expect(page.getByTestId('sf-url-hint')).toHaveCount(0);
  const admin = await (await browser.newContext()).newPage();
  await signInAs(admin, 'admin');
  await admin.goto(`/quotes/${quoteNumber}`);
  await expect(admin.getByTestId('sf-opportunity-plain')).toHaveText(detail.sfOpportunityId);
  const hint = admin.getByTestId('sf-url-hint');
  await expect(hint).toHaveText('Set the Salesforce URL in Admin → Settings');
  await expect(hint).toHaveAttribute('href', '/admin/settings');
  expect(await seriousViolations(admin)).toEqual([]);

  await setInstanceUrl(request, INSTANCE);
  try {
    const href = `${INSTANCE}/lightning/r/Opportunity/${detail.sfOpportunityId}/view`;
    await page.reload();
    const link = page.getByTestId('open-in-salesforce').first();
    // UX-013: the header names the opportunity; the label is the link.
    await expect(link).toHaveText('Salesforce opportunity ↗');
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(page.getByTestId('sf-update-reminder')).toHaveCount(0);
    // FB-18 (W13-31): the ID on the Intake card is the link too, and the Admin's hint has gone.
    const idLink = page
      .getByTestId('open-in-salesforce')
      .filter({ has: page.getByTestId('sf-opportunity-id') });
    await expect(idLink).toHaveAttribute('href', href);
    await expect(idLink).toHaveAttribute('target', '_blank');
    await expect(idLink).toHaveAttribute('rel', 'noopener noreferrer');
    await admin.reload();
    await expect(admin.getByTestId('open-in-salesforce').first()).toHaveAttribute('href', href);
    await expect(admin.getByTestId('sf-url-hint')).toHaveCount(0);

    // Record Awarded (T-035).
    await page.getByRole('button', { name: 'Record customer decision' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: 'Awarded' }).check();
    await dialog.getByLabel(/^Acceptance evidence/).selectOption({ label: 'Purchase order (PO)' });
    await dialog.getByLabel(/^Customer accepted on/).fill(centralToday());
    await dialog.getByRole('button', { name: 'Record decision' }).click();
    await expect(dialog).toHaveCount(0);

    const reminder = page.getByTestId('sf-update-reminder');
    await expect(reminder).toContainText(
      'Update the Salesforce opportunity to match: Verbal Award.',
    );
    await expect(reminder.getByTestId('open-in-salesforce')).toHaveAttribute('href', href);
    expect(await seriousViolations(page)).toEqual([]);

    // Dismissing it writes nothing: the quote is unchanged and the reminder is gone.
    const before = (await (
      await request.get(`/api/v1/quotes/${quoteNumber}`, { headers: as('kam') })
    ).json()) as unknown;
    await reminder.getByRole('button', { name: 'Dismiss the Salesforce reminder' }).click();
    await expect(reminder).toHaveCount(0);
    const after = (await (
      await request.get(`/api/v1/quotes/${quoteNumber}`, { headers: as('kam') })
    ).json()) as unknown;
    expect(after).toEqual(before);
  } finally {
    await setInstanceUrl(request, '');
  }
});
