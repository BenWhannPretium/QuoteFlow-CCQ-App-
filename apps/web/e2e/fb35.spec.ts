import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { signInAs, visibleNavKeys } from './personas';
import { DEV_USER_HEADER } from './quotes';

// FB-35 (N1201-13, provisional): the hand-off roles. The NPI hand-off lead, a CSR lead, a CSR and the NPI
// project engineer (post-award) sign in, land on their Command Center under their own name, and see in
// the Pipeline only the quotes the customer has awarded: a quote still in Engineering is not there.
// They change nothing (apps/api/test/fb35-handoff-roles.int.test.ts covers every write).

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const PERSONAS = [
  { persona: 'npi-lead', role: 'NpiLead', label: 'NPI hand-off lead', title: 'Awards to hand off' },
  { persona: 'csr-lead', role: 'CsrLead', label: 'CSR lead', title: 'Awards for customer success' },
  { persona: 'csr', role: 'Csr', label: 'CSR', title: 'Awarded quotes' },
  {
    persona: 'post-award',
    role: 'PostAward',
    label: 'NPI project engineer (post-award)',
    title: 'Awarded quotes',
  },
] as const;

/** The first quote in a stage, as an Admin sees the Pipeline. */
async function quoteIn(request: APIRequestContext, stage: string): Promise<string> {
  const res = await request.get(`/api/v1/quotes?stage=${stage}&pageSize=1`, {
    headers: { [DEV_USER_HEADER]: 'admin' },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const [first] = ((await res.json()) as { items: { quoteNumber: string }[] }).items;
  expect(first, stage).toBeDefined();
  return first!.quoteNumber;
}

for (const p of PERSONAS) {
  test(`${p.label}: lands on its Command Center and sees only awards in the Pipeline`, async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const award = await quoteIn(request, 'COMMIT_HANDOFF');
    const earlier = await quoteIn(request, 'ENG_REVIEW');

    for (const theme of ['light', 'dark'] as const) {
      await signInAs(page, p.persona, theme);
      for (const size of [LAPTOP, PHONE]) {
        const where = `${theme} ${size.width}`;
        await page.setViewportSize(size);

        // The Command Center, under the role's name, with its static cards and no dashboard.
        await page.goto('/');
        const landing = page.getByTestId('landing');
        await expect(landing).toHaveAttribute('data-role', p.role);
        await expect(page.getByRole('heading', { level: 1, name: p.title })).toBeVisible();
        await expect(page.getByText(`Command Center · ${p.label}`)).toBeVisible();
        await expect(page.getByTestId('landing-card')).toHaveCount(3);
        await expect(page.locator('[data-testid^="dash-"]')).toHaveCount(0);
        expect(await visibleNavKeys(page), where).toEqual(['home', 'pipeline']);
        expect(await sideways(page), `landing ${where}`).toBeLessThanOrEqual(0);
        expect(await seriousViolations(page), `landing ${where}`).toEqual([]);

        // The account menu names the role.
        await page.getByTestId('user-menu').click();
        await expect(page.getByTestId('user-roles')).toContainText(p.label);
        await page.keyboard.press('Escape');

        // The Pipeline has the award and not the quote still in Engineering.
        await page.goto(`/quotes?q=${award}`);
        await expect(page.getByRole('heading', { level: 1, name: 'Pipeline' })).toBeVisible();
        await expect(page.getByTestId(`quote-row-${award}`).first()).toBeVisible();
        expect(await sideways(page), `pipeline ${where}`).toBeLessThanOrEqual(0);
        expect(await seriousViolations(page), `pipeline ${where}`).toEqual([]);
        await page.goto(`/quotes?q=${earlier}`);
        await expect(page.getByTestId('result-count')).toHaveText(/No quotes/);
        await expect(page.getByTestId(`quote-row-${earlier}`)).toHaveCount(0);
      }
    }

    // The award opens; the earlier quote does not.
    await page.setViewportSize(LAPTOP);
    await page.goto(`/quotes/${award}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(award);
    const api = await request.get(`/api/v1/quotes/${earlier}`, {
      headers: { [DEV_USER_HEADER]: p.persona },
    });
    expect([403, 404]).toContain(api.status());
  });
}
