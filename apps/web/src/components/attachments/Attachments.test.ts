import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { quoteQueryKey } from '@/components/GateDecisionDialog';
import { timelineQueryKey } from '@/components/Overrides';

import { attachmentsQueryKey, invalidateAfterRemove } from './Attachments';

/**
 * EN-15 (UAT run 1): removing the current Equipment BOM version on the Attachments tab left the
 * Engineering tab's BOM card on that version until a reload. The card reads the quote detail, so a
 * removal now refetches the quote as well as the file list and the timeline.
 */
const seeded = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const key of [
    quoteQueryKey('CCQ-2026-00001'),
    attachmentsQueryKey({ quoteNumber: 'CCQ-2026-00001' }),
    timelineQueryKey('CCQ-2026-00001'),
    quoteQueryKey('CCQ-2026-00002'),
    attachmentsQueryKey({ draftId: 'draft-1' }),
  ]) {
    qc.setQueryData(key, { seeded: true });
  }
  const stale = (key: readonly unknown[]) => qc.getQueryState(key)?.isInvalidated ?? false;
  return { qc, stale };
};

describe('invalidateAfterRemove', () => {
  it('on a quote: refetches the quote (the Engineering BOM card), its files and its timeline', async () => {
    const { qc, stale } = seeded();
    await invalidateAfterRemove(qc, { quoteNumber: 'CCQ-2026-00001' });
    expect(stale(quoteQueryKey('CCQ-2026-00001'))).toBe(true);
    expect(stale(attachmentsQueryKey({ quoteNumber: 'CCQ-2026-00001' }))).toBe(true);
    expect(stale(timelineQueryKey('CCQ-2026-00001'))).toBe(true);
    // Another quote and an intake draft are left alone.
    expect(stale(quoteQueryKey('CCQ-2026-00002'))).toBe(false);
    expect(stale(attachmentsQueryKey({ draftId: 'draft-1' }))).toBe(false);
  });

  it('on an intake draft: refetches only the draft’s files', async () => {
    const { qc, stale } = seeded();
    await invalidateAfterRemove(qc, { draftId: 'draft-1' });
    expect(stale(attachmentsQueryKey({ draftId: 'draft-1' }))).toBe(true);
    expect(stale(quoteQueryKey('CCQ-2026-00001'))).toBe(false);
  });
});
