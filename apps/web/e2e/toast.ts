import type { Page } from '@playwright/test';

/**
 * A toast in the Messages region (`Toaster.tsx`), by its words. Scoped to the region so the same words
 * elsewhere on the page (the timeline's "CSR assigned: …" entry, a status line) never match too.
 *
 * Wait for it before `seriousViolations`: a toast mounts after the refetch that updates the page, so a
 * spec that only waits for the page can run axe while the toast is still fading in (a colour-contrast
 * failure on its title).
 */
export const toastMessage = (page: Page, text: string | RegExp) =>
  page.getByRole('region', { name: 'Messages' }).getByRole('status').filter({ hasText: text });
