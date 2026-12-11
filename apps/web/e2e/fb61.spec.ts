import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, ok, quoteInFinalReview } from './customer-decision';
import { signInAs } from './personas';
import { freeOpportunities, isoDaysFromNow, submitQuote } from './quotes';

// FB-61 (N1210-09, N1210-24): "Capacity by line" on the Engineering queue page lists two open quotes on
// one line (typed in two spellings) in one group, and a row opens the quote's Capacity tab. Final Review
// says which line a quote runs on, or "No line entered". Synthetic data only; read-only.

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const meId = async (request: APIRequestContext, persona: string) =>
  (
    (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
      user: { id: string };
    }
  ).user.id;

/** Submitted, G1 advanced, the solution saved and one capacity row on the given line. */
async function onLine(request: APIRequestContext, line: string, volume: number) {
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
  );
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G1/decisions`, {
      headers: as('sales-leader'),
      data: { outcomeKey: 'advance' },
    }),
    201,
  );
  await ok(
    request.put(`/api/v1/quotes/${qn}/eng-review`, {
      headers: as('eng-lead'),
      data: {
        processType: 'EBM',
        machineType: 'EBM',
        plantCode: 'AURORA',
        cavitation: 8,
        cycleTimeS: 14.5,
        costLines: [],
      },
    }),
  );
  await ok(
    request.put(`/api/v1/quotes/${qn}/capacity-evidence`, {
      headers: as('eng-lead'),
      data: {
        rows: [
          {
            site: 'AURORA',
            lineAsset: line,
            assumedEffectivenessPct: 70,
            cycleTimeS: 14.5,
            utilizationBeforePct: 62,
            allocatedAnnualVolume: volume,
            analysisDate: isoDaysFromNow(0),
            analystId: await meId(request, 'engineer'),
          },
        ],
      },
    }),
  );
  return qn;
}

test('Capacity by line groups two quotes on one line and opens the Capacity tab', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const tag = `E2E61 ${Date.now().toString(36)}`;
  const a = await onLine(request, `${tag} Line 4`, 300_000);
  const b = await onLine(request, `  ${tag.toLowerCase()}   LINE 4 `, 200_000);

  await signInAs(page, 'eng-lead');
  await page.goto('/queue/engineering');
  // Closed by default: the queue reads as before until someone opens the table.
  await expect(page.getByTestId('capacity-line-group')).toHaveCount(0);
  await page.getByTestId('capacity-by-line-show').click();
  const section = page.getByTestId('capacity-by-line');
  await expect(section).toBeVisible();
  await expect(section.getByTestId('capacity-by-line-caveat')).toContainText(
    'two spellings are two lines',
  );
  await section.getByTestId('capacity-by-line-search').fill(tag);
  const group = section.getByTestId('capacity-line-group');
  await expect(group).toHaveCount(1);
  await expect(group.getByTestId('capacity-line-totals')).toContainText('2 quotes');
  await expect(group.getByTestId('capacity-line-totals')).toContainText('500,000');
  await expect(group.getByTestId(`capacity-line-row-${a}`)).toBeVisible();
  await expect(group.getByTestId(`capacity-line-row-${b}`)).toBeVisible();

  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [LAPTOP, PHONE]) {
      await page.setViewportSize(size);
      await expect(group).toBeVisible();
      expect(await sideways(page), `${theme} ${size.width}`).toBeLessThanOrEqual(1);
    }
    expect(await seriousViolations(page), theme).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize(LAPTOP);

  await group.getByTestId(`capacity-line-row-${a}`).getByRole('link', { name: a }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${a}\\?tab=capacity#capacity-evidence$`));
});

test('Final Review says which line the quote runs on, or that none was entered', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const qn = await quoteInFinalReview(
    request,
    await meId(request, 'engineer'),
    await meId(request, 'pricing'),
    { preferShared: true },
  );
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}/review`);
  const line = page.getByTestId('review-capacity-runs-on').first();
  await expect(line).toContainText('Runs on');
  await expect(line).toContainText('No line entered');
  await expect(line).toContainText('utilization 62%');
});
