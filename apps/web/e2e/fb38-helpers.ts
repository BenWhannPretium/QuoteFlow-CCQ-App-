import { expect, type APIRequestContext, type Page } from '@playwright/test';

import { seriousViolations } from './axe';
import { as, ok } from './customer-decision';
import { freeOpportunities, signOffCapacity, submitQuote } from './quotes';

// FB-38 (Dec 3 feedback, N1203-08 to N1203-10): helpers shared by fb38.spec.ts (flags off) and
// fb38-flags.spec.ts (flags on, its own project: it switches a global setting). Synthetic data only.

export { as, ok };

/** Provisions the persona (the e2e database is config-seeded only) and returns who it is. */
export const me = async (request: APIRequestContext, persona: string) =>
  (
    (await (await request.get('/api/v1/me', { headers: as(persona) })).json()) as {
      user: { id: string; displayName: string };
    }
  ).user;

/** A qualified quote waiting in Engineering. */
export async function inEngineering(request: APIRequestContext) {
  for (const p of ['kam', 'sales-leader', 'eng-lead', 'pricing-lead']) await me(request, p);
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
  return qn;
}

/** A quote Engineering advanced into Quoting ($0 preliminary capital: no capital needed). */
export async function inQuoting(request: APIRequestContext) {
  const qn = await inEngineering(request);
  const engineer = await me(request, 'engineer');
  const put = (path: string, data: unknown) =>
    ok(request.put(`/api/v1/quotes/${qn}/${path}`, { headers: as('eng-lead'), data }));
  await put('eng-review', {
    processType: 'EBM',
    machineType: 'EBM',
    plantCode: 'AURORA',
    cavitation: 8,
    cycleTimeS: 14.5,
    prelimCapitalUsd: 0,
  });
  await put('capacity-evidence', {
    rows: [
      {
        site: 'AURORA',
        assumedEffectivenessPct: 70,
        cycleTimeS: 14.5,
        utilizationBeforePct: 62,
        analysisDate: '2026-10-26',
        analystId: engineer.id,
      },
    ],
  });
  await signOffCapacity(request, qn);
  await ok(
    request.post(`/api/v1/quotes/${qn}/gates/G2/decisions`, {
      headers: as('eng-lead'),
      data: { outcomeKey: 'proceed' },
    }),
    201,
  );
  return qn;
}

/** Records a send-back to the KAM through the API. */
export const sendBack = (
  request: APIRequestContext,
  qn: string,
  gateKey: 'G2' | 'G3',
  persona: string,
) =>
  ok(
    request.post(`/api/v1/quotes/${qn}/gates/${gateKey}/decisions`, {
      headers: as(persona),
      data: {
        outcomeKey: gateKey === 'G3' ? 'rework_kam' : 'rework',
        reasonCode: 'missing_information',
        note: 'Please check the intake answers',
      },
    }),
    201,
  );

/** `field_flags_enabled` through the Admin settings API. */
export async function setFieldFlags(request: APIRequestContext, on: boolean) {
  const key = 'field_flags_enabled';
  const list = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const row = (
    (await list.json()) as { items: { key: string; version: number; value: unknown }[] }
  ).items.find((s) => s.key === key)!;
  expect(row, `${key} is seeded`).toBeTruthy();
  if (row.value === on) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${key}`, {
      headers: as('admin'),
      data: { version: row.version, changeReason: 'FB-38 e2e', value: on },
    }),
  );
}

/** The KAM's rework of `qn`, at the review step. */
export async function reworkAtReview(page: Page, qn: string) {
  await page.goto(`/intake/new?rework=${qn}`);
  await expect(page.getByTestId('rework-notice')).toBeVisible();
  const wizard = page.getByTestId('intake-wizard');
  await expect(wizard).toHaveAttribute('data-step', /[1-4]/);
  while ((await wizard.getAttribute('data-step')) !== '4') {
    await page.getByRole('button', { name: /^Next/ }).click();
  }
}

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

/** 1366 × 768 and 390 px, light and dark: nothing scrolls sideways; axe clean in each theme. */
export async function checkLayouts(page: Page, where: string) {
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
