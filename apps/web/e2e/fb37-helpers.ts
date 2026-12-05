import type { APIRequestContext, Page } from '@playwright/test';

import { as, ok, quoteInFinalReview } from './customer-decision';

// FB-37: shared by fb37.spec.ts and fb37-legal-required.spec.ts.

export const LAPTOP = { width: 1366, height: 768 };
export const PHONE = { width: 390, height: 844 };
export const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

export const userId = async (request: APIRequestContext, persona: string) =>
  (
    (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
      user: { id: string };
    }
  ).user.id;

/**
 * In Final Review with a Legal trigger (the customer commits to tooling), payment terms Net 30 and,
 * unless `confirm` is false, the capital terms confirmed by the approver.
 */
export async function legalTriggered(
  request: APIRequestContext,
  opts: { confirm?: boolean; capital?: Record<string, unknown> } = {},
): Promise<string> {
  const qn = await quoteInFinalReview(
    request,
    await userId(request, 'engineer'),
    await userId(request, 'pricing'),
    { preferShared: true },
  );
  const put = (path: string, persona: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/${path}`, { headers: as(persona), data }));
  await put('terms', 'kam', { termsPaymentTermsCode: 'NET_30', termsToolingCommitment: true });
  if (opts.confirm !== false) {
    await put('terms/capital', 'approver', {
      toolingFundingModel: 'COMPANY_FUNDED',
      termsMoldOwnership: 'PRETIUM',
      termsAmortized: false,
      termsMinSupply: 'None',
      termsAgreementInPlace: false,
      finalized: true,
    });
  } else if (opts.capital) {
    await put('terms/capital', 'approver', opts.capital);
  }
  return qn;
}

/** The Legal review fields on the Commercial terms tab. */
export const legal = (page: Page) => ({
  date: page.getByLabel('Legal reviewed on'),
  reviewer: page.getByLabel('Reviewed by (Legal)'),
  note: page.getByLabel('Legal note'),
  save: page.getByTestId('terms').getByRole('button', { name: 'Save terms' }),
});

/** The error shown under a field (`Field` ties it with aria-describedby). */
export const errorUnder = (page: Page, label: string) =>
  page
    .getByLabel(label)
    .locator('xpath=ancestor::div[contains(@class,"grid")][1]')
    .locator('[id$="-error"]');
