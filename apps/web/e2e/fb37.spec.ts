import { expect, test } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, centralToday } from './customer-decision';
import { LAPTOP, PHONE, errorUnder, legal, legalTriggered, sideways } from './fb37-helpers';
import { signInAs } from './personas';

// FB-37 (Nov 30 to Dec 3 feedback; N1203-01 to N1203-07): Final Review and the Commercial terms tab.
// Synthetic data only; the quotes are created through the API. `g4_required_checks` stays at its seed
// here (the Legal review is a warning); fb37-legal-required.spec.ts runs the cases where it blocks.

test.describe('N1203-01: the Legal review (Legal a warning, the seed)', () => {
  test('saved on Commercial terms, Final Review clears the warning without a reload and releases', async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const qn = await legalTriggered(request);
    // Sales leader and approver at once, as on the test site: records the Legal review and decides.
    await signInAs(page, 'multi-role');
    await page.setViewportSize(LAPTOP);
    await page.goto(`/quotes/${qn}/review`);
    const warning = page.locator('li[data-code="LEGAL_REVIEW_NOT_RECORDED"]');
    await expect(warning).toBeVisible();

    // To the tab by the warning's own link (in the app, no reload), record the review, back again.
    await warning.getByRole('link', { name: 'Open the Commercial terms tab' }).click();
    const l = legal(page);
    await l.date.fill(centralToday());
    await l.reviewer.fill('Legal reviewer (synthetic)');
    await l.save.click();
    await expect(page.getByTestId('terms').getByText('Saved')).toBeVisible();
    await page.getByTestId('open-final-review').click();
    await expect(page.getByTestId('review-screen')).toBeVisible();

    await expect(warning).toHaveCount(0);
    await expect(page.getByTestId('review-legal')).toContainText(`Reviewed ${centralToday()}`);
    await page
      .getByTestId('decision-bar')
      .getByRole('button', { name: 'Decide final review' })
      .click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: 'Advance (release the offer)', exact: true }).check();
    await dialog.getByRole('button', { name: 'Record decision' }).click();
    // FB-52 (N1210-04): the approver stays on the quote and reads what happens next.
    await expect(page.getByTestId('after-decision')).toBeVisible();
    const quote = (await (
      await request.get(`/api/v1/quotes/${qn}`, { headers: as('approver') })
    ).json()) as { stageKey: string };
    expect(quote.stageKey).toBe('CUSTOMER_DECISION');
  });

  test('a reviewer and a note but no date: the date field says it is what is missing', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const qn = await legalTriggered(request);
    await signInAs(page, 'sales-leader');
    await page.goto(`/quotes/${qn}?tab=commercial`);
    const l = legal(page);
    await l.reviewer.fill('Legal reviewer (synthetic)');
    await l.note.fill('Looked at the tooling clause');
    await l.save.click();
    await expect(l.date).toHaveAttribute('aria-invalid', 'true');
    await expect(errorUnder(page, 'Legal reviewed on')).toHaveText(
      'Add the date Legal reviewed it',
    );
    // Nothing was saved.
    const saved = (await (
      await request.get(`/api/v1/quotes/${qn}`, { headers: as('sales-leader') })
    ).json()) as { commercial: { legal: { reviewerName: string | null } } };
    expect(saved.commercial.legal.reviewerName).toBeNull();
  });

  test('a refused Legal save: each message is under its own field', async ({ page, request }) => {
    test.setTimeout(120_000);
    const qn = await legalTriggered(request);
    await signInAs(page, 'sales-leader');
    await page.goto(`/quotes/${qn}?tab=commercial`);
    const l = legal(page);
    // A date in the future, refused by the server: under the date, not in the list below the form.
    await l.date.fill('2099-01-01');
    await l.reviewer.fill('Legal reviewer (synthetic)');
    await l.save.click();
    await expect(l.date).toHaveAttribute('aria-invalid', 'true');
    await expect(errorUnder(page, 'Legal reviewed on')).toHaveText(
      'The Legal review date cannot be in the future',
    );
    // A date and no reviewer.
    await l.date.fill(centralToday());
    await l.reviewer.fill('');
    await l.save.click();
    await expect(l.reviewer).toHaveAttribute('aria-invalid', 'true');
    await expect(errorUnder(page, 'Reviewed by (Legal)')).toHaveText(
      'Say who in Legal reviewed it',
    );
    // Only that message: the earlier refusal is not left standing.
    await expect(page.getByTestId('terms').getByRole('alert')).toHaveText([
      'Say who in Legal reviewed it',
    ]);
  });
});

test('N1203-02, N1203-03, N1203-05, N1203-07: markers from config, one funding model, the exception by the payment terms, the decision at the end', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const qn = await legalTriggered(request, { confirm: false });
  // A non-standard term opens the exception (Leadership decides Net 60 in the provisional routes).
  const terms = await request.put(`/api/v1/quotes/${qn}/terms`, {
    headers: as('kam'),
    data: { termsPaymentTermsCode: 'NET_60' },
  });
  expect(terms.status()).toBe(200);

  // The sales leader: terms editable, MOQ and funding read-only (Engineering's), capital terms pre-fill.
  await signInAs(page, 'sales-leader');
  await page.goto(`/quotes/${qn}?tab=commercial`);
  const panel = page.getByTestId('commercial-panel');
  // FB-41 (N1204-08) changed this: the key says what the asterisks mean (it read "Required to submit").
  await expect(panel.getByTestId('release-required-key')).toContainText(
    'are needed before Final Review can release the offer.',
  );
  // The seed requires the tooling commitment and the capital terms; the Legal review is a warning.
  await expect(panel.getByLabel('Customer tooling commitment (required)')).toBeVisible();
  await expect(panel.getByLabel('Legal reviewed on', { exact: true })).toBeVisible();
  await expect(panel.getByLabel('Mold ownership (required)')).toBeVisible();
  // One funding model, under MOQ & tooling funding.
  await expect(panel.getByTestId('moq-funding-heading')).toHaveText('MOQ & tooling funding');
  await expect(panel.getByText(/funding model/i)).toHaveCount(1);
  await expect(panel.getByTestId('capital-terms').getByText(/funding/i)).toHaveCount(0);
  // The exception's state under the payment terms, and its card straight after the terms.
  const line = panel.getByTestId('terms-exception-line');
  await expect(line).toHaveText('Exception: Waiting for Leadership · View');
  await line.getByRole('link', { name: 'View' }).click();
  await expect(panel.getByTestId('terms-exception')).toBeInViewport();
  const order = await panel.evaluate((el) =>
    ['terms', 'terms-exception', 'engineering-terms', 'capital-terms'].map((id) =>
      el.innerHTML.indexOf(`data-testid="${id}"`),
    ),
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));

  // Engineering still changes the funding model (with MOQ).
  await signInAs(page, 'eng-lead');
  await page.goto(`/quotes/${qn}?tab=commercial`);
  const eng = page.getByTestId('engineering-terms');
  await eng.getByLabel(/Tooling funding model/).selectOption('CUSTOMER_FUNDED');
  await eng.getByRole('button', { name: 'Save MOQ and funding' }).click();
  await expect(eng.getByText('Saved')).toBeVisible();
  await expect(page.getByTestId('commercial-panel').getByLabel(/funding model/i)).toHaveCount(1);

  // The approver changes it at Final Review, in the same place, through the capital-terms route.
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}?tab=commercial`);
  const appr = page.getByTestId('engineering-terms');
  await expect(appr.getByLabel('MOQ')).toHaveCount(0);
  await appr.getByLabel(/Tooling funding model/).selectOption('COMPANY_FUNDED');
  await appr.getByRole('button', { name: 'Save funding model' }).click();
  await expect(appr.getByText('Saved')).toBeVisible();
  const saved = (await (
    await request.get(`/api/v1/quotes/${qn}`, { headers: as('approver') })
  ).json()) as { commercial: { terms: { toolingFundingModel: string } } };
  expect(saved.commercial.terms.toolingFundingModel).toBe('COMPANY_FUNDED');
  await expect(page.getByTestId('commercial-panel').getByLabel(/funding model/i)).toHaveCount(1);

  // N1203-05: the decision at the end of the tab.
  const decide = page.getByTestId('commercial-review-and-decide');
  await decide.scrollIntoViewIfNeeded();
  await decide.click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${qn}/review$`));
});

test('N1203-03, N1203-04, N1203-07: Final Review shows the funding model once, Capital terms with a heading, one capital-terms line', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const qn = await legalTriggered(request, {
    confirm: false,
    capital: { toolingFundingModel: 'COMPANY_FUNDED', termsAmortized: false },
  });
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}/review`);
  const section = page.getByTestId('review-terms-legal');
  await expect(section.getByRole('heading', { name: 'Capital terms' })).toBeVisible();
  await expect(section.getByText(/funding model/i)).toHaveCount(1);
  await expect(section.getByText('Not confirmed by the approver yet.')).toBeVisible();
  await expect(section.getByText(/confirm the capital terms/i)).toHaveCount(0);

  // One line names what is unanswered; nothing is listed twice.
  const items = page.getByTestId('review-blockers').locator('li');
  const texts = await items.allInnerTexts();
  expect(new Set(texts).size).toBe(texts.length);
  // FB-41 (N1204-07) changed this: every Commercial-terms blocker is one line, counted, to the tab's first
  // unanswered field. It read "Confirm the capital terms: mold ownership, minimum supply, agreement in
  // place" with "Go to the field" on this page.
  const capital = items.filter({ hasText: 'Commercial terms tab' });
  await expect(capital).toHaveCount(1);
  await expect(capital).toContainText(
    'Answer the required questions on the Commercial terms tab (3 left)',
  );
  await capital.getByRole('link', { name: 'Open the Commercial terms tab' }).click();
  await expect(
    page.getByTestId('commercial-panel').getByRole('combobox', { name: /Mold ownership/ }),
  ).toBeFocused();
});

test('N1203-03 fix-forward: Confirm capital terms on the tab says when the funding model is missing', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  // Every capital term but the funding model (which the tab shows under MOQ & tooling funding).
  const qn = await legalTriggered(request, {
    confirm: false,
    capital: {
      toolingFundingModel: null,
      termsMoldOwnership: 'PRETIUM',
      termsAmortized: false,
      termsMinSupply: 'None',
      termsAgreementInPlace: false,
    },
  });
  await signInAs(page, 'approver');
  await page.setViewportSize(LAPTOP);
  await page.goto(`/quotes/${qn}?tab=commercial`);
  const capital = page.getByTestId('capital-terms');
  await capital.getByTestId('confirm-capital-terms').click();
  const refused = capital.getByTestId('capital-funding-error');
  await expect(refused).toContainText('Confirming the capital terms needs the funding model');
  await refused.getByRole('button', { name: 'Set it under MOQ & tooling funding' }).click();
  await expect(
    page.getByTestId('engineering-terms').getByLabel(/Tooling funding model/),
  ).toBeFocused();
  await expect(capital.getByTestId('capital-terms-confirmed')).toHaveText(
    'Not confirmed by the approver yet.',
  );
});

test('N1203-06: a future proposal date is flagged as it is typed', async ({ page, request }) => {
  test.setTimeout(120_000);
  const qn = await legalTriggered(request);
  await signInAs(page, 'approver');
  await page.goto(`/quotes/${qn}/review`);
  await page
    .getByTestId('decision-bar')
    .getByRole('button', { name: 'Decide final review' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Advance (release the offer)', exact: true }).check();
  const issued = dialog.getByLabel('Proposal issued (defaults to now)');
  await expect(issued).toHaveAttribute('max', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  await expect(issued).not.toHaveAttribute('aria-invalid', 'true');
  await issued.fill('2099-01-01T09:00');
  // Before Record decision.
  await expect(issued).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByTestId('issued-in-future')).toHaveText(
    'The proposal issue date can’t be in the future: enter the date it was actually sent.',
  );
  await expect(issued).toHaveAccessibleDescription(/can’t be in the future/);
  await issued.fill('2026-01-05T09:00');
  await expect(dialog.getByTestId('issued-in-future')).toHaveCount(0);
});

test('FB-37 screens at 1366 × 768 and 390 px, light and dark: no sideways scroll, axe clean', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  const qn = await legalTriggered(request, { confirm: false });
  for (const [persona, url, ready] of [
    ['sales-leader', `/quotes/${qn}?tab=commercial`, 'commercial-panel'],
    ['approver', `/quotes/${qn}?tab=commercial`, 'commercial-review-and-decide'],
    ['approver', `/quotes/${qn}/review`, 'review-screen'],
  ] as const) {
    for (const theme of ['light', 'dark'] as const) {
      await signInAs(page, persona, theme);
      for (const size of [LAPTOP, PHONE]) {
        await page.setViewportSize(size);
        await page.goto('about:blank');
        await page.goto(url);
        await expect(page.getByTestId(ready)).toBeVisible();
        const where = `${persona} ${url} ${theme} ${size.width}`;
        expect(await sideways(page), where).toBeLessThanOrEqual(0);
        expect(await seriousViolations(page), where).toEqual([]);
      }
    }
  }
});
