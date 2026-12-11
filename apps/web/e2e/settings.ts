import { expect, type APIRequestContext } from '@playwright/test';

import { as, ok } from './customer-decision';

/**
 * A global app setting read and written through the Admin API, for the specs (and the setup project) that
 * change one and put it back. Synthetic data only.
 */
export async function readSetting(request: APIRequestContext, key: string) {
  const res = await request.get('/api/v1/admin/config/settings', { headers: as('admin') });
  const list = (await res.json()) as { items: { key: string; version: number; value: unknown }[] };
  const row = list.items.find((s) => s.key === key);
  expect(row, key).toBeDefined();
  return row!;
}

export async function writeSetting(
  request: APIRequestContext,
  key: string,
  value: unknown,
  changeReason = 'e2e',
) {
  const row = await readSetting(request, key);
  if (JSON.stringify(row.value) === JSON.stringify(value)) return;
  await ok(
    request.patch(`/api/v1/admin/config/settings/${key}`, {
      headers: as('admin'),
      data: { version: row.version, changeReason, value },
    }),
  );
}

/** FB-52 (N1210-02): where the Legal review is recorded. Seeded COMMIT_HANDOFF. */
export const LEGAL_REVIEW_STAGE = 'legal_review_stage';
