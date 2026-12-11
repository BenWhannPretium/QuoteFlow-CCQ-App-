import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, centralToday, ok, quoteInCustomerDecision } from './customer-decision';
import { signInAs } from './personas';
import { freeOpportunities, isoDaysFromNow, submitQuote } from './quotes';

// FB-39 (Dec 2 and Dec 3 feedback; N1203-12 to N1203-17). The capacity sign-off is the production
// scheduler's alone (engineering.spec.ts and fb16.spec.ts walk it); here: the promise date on the hand-off
// card (N1203-13), a PDF whose name holds special characters opens from its link (N1203-15), and closing a
// quote through "Start a linked re-quote" sets the Salesforce reminder, with the old quote refreshed once
// the re-quote is submitted (N1203-16, N1203-17). Checked at 1366 × 768 and 390 px, light and dark, axe
// clean. Synthetic data only (SF_MODE=fake, FILESTORE_MODE=local).

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Both sizes, both themes, on the page as it stands: no sideways scroll, axe clean. */
async function checkLayouts(page: Page, where: string) {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of [PHONE, LAPTOP]) {
      await page.setViewportSize(size);
      expect(await sideways(page), `${where} ${theme} ${size.width}`).toBeLessThanOrEqual(0);
      expect(await seriousViolations(page), `${where} ${theme} ${size.width}`).toEqual([]);
    }
  }
  await page.emulateMedia({ colorScheme: null });
}

const meId = async (request: APIRequestContext, persona: string) =>
  (
    (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
      user: { id: string };
    }
  ).user.id;

async function people(request: APIRequestContext) {
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing', 'approver', 'pricing-lead']) {
    await request.get('/api/v1/me', { headers: as(p) });
  }
  return { engineerId: await meId(request, 'engineer'), pricingId: await meId(request, 'pricing') };
}

/**
 * A one-page PDF a viewer opens (synthetic content, a real file: header, objects, cross-reference table
 * and trailer).
 */
function onePagePdf(): Buffer {
  const text = 'BT /F1 18 Tf 72 720 Td (Synthetic test drawing) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

test('the promise date on the hand-off card: set, then changed with a reason; read-only for others', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { engineerId, pricingId } = await people(request);
  // Built through the API, so it takes an opportunity that already has a quote, leaving the free ones
  // to the specs that pick one in the intake (intake.spec.ts runs after this file).
  const qn = await quoteInCustomerDecision(request, engineerId, pricingId, { preferShared: true });
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G5/decisions`, {
      headers: as('kam'),
      data: { outcomeKey: 'awarded', reasonCode: 'po', acceptedAt: centralToday() },
    }),
    201,
  );

  await signInAs(page, 'kam');
  await page.goto(`/quotes/${qn}?tab=overview#handoff`);
  const card = page.getByTestId('handoff-card');
  const promise = card.getByTestId('promise-date');
  await expect(promise.getByLabel('Promise date')).toBeVisible();
  await expect(promise).toContainText('The launch date first committed to the customer');
  await expect(promise.getByTestId('promise-date-reason')).toHaveCount(0);

  // First date: no reason needed.
  const first = isoDaysFromNow(120);
  await promise.getByTestId('promise-date-input').fill(first);
  await promise.getByRole('button', { name: 'Save promise date' }).click();
  await expect(page.getByText('Promise date saved')).toBeVisible();
  await expect(promise.getByTestId('promise-date-input')).toHaveValue(first);

  // A change asks why, and saves only with a reason.
  const later = isoDaysFromNow(150);
  await promise.getByTestId('promise-date-input').fill(later);
  const reason = promise.getByTestId('promise-date-reason');
  await expect(reason).toBeVisible();
  const save = promise.getByRole('button', { name: 'Save promise date' });
  await expect(save).toBeDisabled();
  await reason.fill('The tooling slipped two weeks.');
  await save.click();
  await expect(promise.getByTestId('promise-date-input')).toHaveValue(later);
  await expect(promise.getByTestId('promise-date-reason')).toHaveCount(0);
  await checkLayouts(page, 'promise date (KAM)');

  // On the timeline, with the reason.
  await page.goto(`/quotes/${qn}?tab=overview`);
  await expect(page.getByText('The tooling slipped two weeks.').first()).toBeVisible();

  // A role that cannot set it reads it.
  await signInAs(page, 'post-award');
  // A fresh document load (the next URL differs from this one by its hash only), so the persona switches.
  await page.goto('about:blank');
  await page.goto(`/quotes/${qn}?tab=overview#handoff`);
  const readOnly = page.getByTestId('handoff-card').getByTestId('promise-date');
  await expect(readOnly.getByTestId('promise-date-value')).not.toContainText('Not set');
  await expect(readOnly.getByTestId('promise-date-input')).toHaveCount(0);
  await checkLayouts(page, 'promise date (read-only)');
});

test('a PDF whose name holds special characters uploads and opens from its link', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const pdf = onePagePdf();
  const name = "Mold #12 – O'Brien & Co (1) ébauche.pdf";
  const qn = await submitQuote(
    request,
    await freeOpportunities(request, 1, { preferShared: true }),
  );
  const uploaded = await request.post(`/api/v1/quotes/${qn}/attachments`, {
    headers: as('kam'),
    multipart: {
      kind: 'bottle_drawing',
      size: String(pdf.length),
      file: { name, mimeType: 'application/pdf', buffer: pdf },
    },
  });
  expect(uploaded.status(), await uploaded.text()).toBe(201);

  // The link the attachment row uses: 200, a PDF, the bytes as uploaded, a header a browser accepts.
  const { item } = (await uploaded.json()) as { item: { id: string; fileName: string } };
  expect(item.fileName).toBe(name);
  const link = (await (
    await request.get(`/api/v1/attachments/${item.id}/download?format=json`, {
      headers: as('engineer'),
    })
  ).json()) as { url: string; fileName: string };
  const file = await request.get(link.url);
  expect(file.status()).toBe(200);
  expect(file.headers()['content-type']).toBe('application/pdf');
  expect(Buffer.from(await file.body())).toEqual(pdf);
  expect(file.headers()['content-disposition']).toContain(
    "filename*=UTF-8''Mold%20%2312%20%E2%80%93%20O%27Brien%20%26%20Co%20%281%29%20%C3%A9bauche.pdf",
  );

  // In the browser, from the attachment row: the file arrives under its display name.
  await signInAs(page, 'engineer');
  await page.goto(`/quotes/${qn}?tab=attachments`);
  const row = page.getByTestId('attachment-row').filter({ hasText: 'ébauche.pdf' });
  await expect(row).toContainText(name);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    row.getByRole('button', { name: /^Download/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(name);
  expect(await download.failure()).toBeNull();
  await checkLayouts(page, 'attachments with a special name');
});

test('closing through "Start a linked re-quote" sets the Salesforce reminder; the old quote is refreshed after submit', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const { engineerId, pricingId } = await people(request);
  // Released 40 days ago: the 30-day validity (seed) is over; still open at Customer Decision. On an
  // opportunity that already has another quote, so this test takes none of the free ones the intake
  // specs pick from (a linked re-quote is not asked to confirm a separate quote, FB-26).
  const old = await quoteInCustomerDecision(request, engineerId, pricingId, {
    issuedDaysAgo: 40,
    preferShared: true,
  });

  await signInAs(page, 'kam');
  await page.goto(`/quotes/${old}`);
  await expect(page.getByTestId('sf-update-reminder')).toHaveCount(0);
  const start = page.getByTestId('start-requote');
  await start.getByRole('button', { name: 'Start a linked re-quote' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByTestId('requote-reason').selectOption({ label: 'Proposal validity lapsed' });
  await dialog.getByTestId('requote-note').fill('The customer came back after the validity date.');
  // FB-62 (N1210-25): an expired quote asks whether anything changed; this is the full re-quote.
  await dialog.getByTestId('requote-mode-full').check();
  await dialog.getByRole('button', { name: 'Start the re-quote' }).click();
  await expect(page).toHaveURL(/\/intake\/new\?draft=/);
  // N1203-16: the toast asks for the Salesforce update, as the Record outcome dialog does.
  await expect(page.getByText(`${old} closed as expired; re-quote draft started`)).toBeVisible();
  await expect(page.getByText(/the Salesforce opportunity/).first()).toBeVisible();

  // The old quote, opened before the re-quote is submitted: the reminder, and the draft to continue.
  await page.goto(`/quotes/${old}`);
  await expect(page.getByTestId('sf-update-reminder')).toContainText('Salesforce opportunity');
  await expect(page.getByText('Continue the re-quote draft')).toBeVisible();
  await checkLayouts(page, 'old quote with the reminder');
  await page.getByText('Continue the re-quote draft').click();

  // Submit the re-quote (the need-by date is not copied).
  await expect(page).toHaveURL(/\/intake\/new\?draft=/);
  await page.getByRole('button', { name: /^Next/ }).click();
  await page.locator('#intake-quote-needed-by').fill(isoDaysFromNow(21));
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByTestId('intake-wizard')).toHaveAttribute('data-step', '4');
  await page.getByRole('button', { name: 'Submit to CCQ' }).click();
  await expect(page.getByTestId('submitted')).toBeVisible();
  await page.getByRole('link', { name: 'Open the quote' }).click();

  // N1203-17: back on the old quote without a reload, it names the new quote; the draft line is gone.
  await page.getByTestId('requote-of').getByRole('link', { name: old }).click();
  await expect(page.getByTestId('requoted-as')).toContainText('Re-quoted as');
  await expect(page.getByText('Continue the re-quote draft')).toHaveCount(0);
});
