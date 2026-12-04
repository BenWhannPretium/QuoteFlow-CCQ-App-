import { expect, test } from '@playwright/test';

import {
  as,
  checkLayouts,
  inEngineering,
  reworkAtReview,
  setFieldFlags,
} from './fb38-helpers';
import { signInAs } from './personas';

// FB-38 (Dec 3 feedback, N1203-10): flag a field, end to end with `field_flags_enabled` on. A global
// app setting, so this runs in its own project after the others and switches it off again when it ends.
// The engineering lead flags two intake answers with notes and sends the quote back; the KAM sees them
// listed and outlined, fixes them and resubmits, and the flags clear. Synthetic data only.

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await setFieldFlags(request, true);
});
test.afterAll(async ({ request }) => {
  await setFieldFlags(request, false);
});

test('an engineering lead flags two answers, sends the quote back, and the KAM fixes them', async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const qn = await inEngineering(request);

  // ── The engineering lead flags Market and Resin on the intake card ──
  const lead = await (await browser.newContext()).newPage();
  await signInAs(lead, 'eng-lead');
  await lead.setViewportSize({ width: 1366, height: 768 });
  await lead.goto(`/quotes/${qn}?tab=overview`);
  const card = lead.getByTestId('glance-intake');
  for (const [label, note] of [
    ['Market', 'Is this Food or Beverage?'],
    ['Resin', 'Confirm the resin with the customer'],
  ] as const) {
    await card.getByRole('button', { name: `Flag ${label} for the KAM` }).click();
    const box = lead.getByTestId(`flag-box-${label === 'Market' ? 'market' : 'resin'}`);
    await expect(box).toContainText('The KAM sees this note when you send the quote back.');
    // Never a one-click flag: Save waits for a note.
    await expect(box.getByTestId('flag-save')).toBeDisabled();
    await box.getByTestId('flag-note').fill(note);
    await expect(box).toContainText(`${[...note].length} of 200 characters`);
    if (label === 'Market') await checkLayouts(lead, 'flag note box');
    await box.getByTestId('flag-save').click();
    await expect(box).toHaveCount(0);
    await expect(
      card.getByRole('button', { name: `${label}: flagged for the KAM` }),
    ).toHaveAttribute('data-flagged', 'true');
  }
  // The note shows on focus.
  await card.getByRole('button', { name: 'Market: flagged for the KAM' }).focus();
  await expect(lead.getByTestId('flag-tooltip-market')).toContainText('Is this Food or Beverage?');
  await lead.keyboard.press('Escape');
  await checkLayouts(lead, 'flagged intake card');

  // ── The send-back dialog lists them, saying they go to the KAM ──
  await lead.goto(`/quotes/${qn}?tab=engineering`);
  await lead.getByTestId('engineering-tab').getByTestId('decide-other').click();
  const dialog = lead.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Send back to…', exact: true }).check();
  await dialog.getByLabel('Send to (required)').selectOption({ label: 'The KAM (fix the intake)' });
  const listed = dialog.getByTestId('decision-flags');
  await expect(listed).toContainText('These flags go to the KAM with this send-back');
  await expect(listed).toContainText('You flagged Market: Is this Food or Beverage?');
  await expect(listed).toContainText('You flagged Resin: Confirm the resin with the customer');
  await dialog.getByLabel('Reason (required)').selectOption({ label: 'Missing information' });
  await dialog.getByLabel('Note (required)').fill('See the two flagged answers');
  await checkLayouts(lead, 'send-back dialog');
  await dialog.getByRole('button', { name: 'Record decision' }).click();
  await expect(dialog).toHaveCount(0);
  await lead.context().close();

  // ── The KAM sees them on the quote and in the rework, outlined, and fixes them ──
  const kam = await (await browser.newContext()).newPage();
  await signInAs(kam, 'kam');
  await kam.setViewportSize({ width: 1366, height: 768 });
  await kam.goto(`/quotes/${qn}`);
  const banner = kam.getByTestId('rework-banner-flags');
  await expect(banner).toContainText('Market: Is this Food or Beverage?');
  await expect(banner).toContainText('Resin: Confirm the resin with the customer');

  await kam.goto(`/intake/new?rework=${qn}`);
  const notice = kam.getByTestId('rework-flags');
  await expect(notice).toContainText('What to fix:');
  await expect(notice).toContainText('Is this Food or Beverage?');
  await notice.getByTestId('rework-flag-market').click();
  await expect(kam.getByTestId('intake-wizard')).toHaveAttribute('data-step', '3');
  await expect(kam.locator('#intake-market')).toBeFocused();
  await expect(kam.locator('[data-field="intake-market"]')).toHaveAttribute('data-flagged', '');
  await expect(kam.getByTestId('flag-note-intake-market')).toContainText(
    'Is this Food or Beverage?',
  );
  await expect(kam.locator('[data-field="intake-resin"]')).toHaveAttribute('data-flagged', '');
  await checkLayouts(kam, 'flagged fields in the rework');

  await reworkAtReview(kam, qn);
  await kam.getByRole('button', { name: 'Submit to CCQ' }).click();
  await expect(kam.getByTestId('submitted')).toContainText('resubmitted');
  await kam.context().close();

  // ── The resubmit cleared them ──
  const after = (await (
    await request.get(`/api/v1/quotes/${qn}/field-flags`, { headers: as('sales-leader') })
  ).json()) as { enabled: boolean; flags: unknown[] };
  expect(after).toMatchObject({ enabled: true, flags: [] });
  const quote = (await (
    await request.get(`/api/v1/quotes/${qn}`, { headers: as('kam') })
  ).json()) as { rework: unknown };
  expect(quote.rework).toBeNull();
});
