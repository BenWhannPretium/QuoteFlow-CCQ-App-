import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { raw, testDb } from './helpers';
import type { Tx } from '../src/client';
import { uuidv7 } from '../src/ids';
import {
  insertCapacityEvidence,
  listCapacityEvidence,
  listCapacityEvidenceWithNames,
  loadQuoteState,
} from '../src/repos/index';

const { db } = testDb();

/**
 * Capacity rows saved in one request share `analysis_date` and `created_at` (the transaction's time).
 * Every read must still return them in one fixed order (the id breaks the tie), or two reads of the same
 * quote can differ: MCP-06's assistant-equals-web comparison failed in CI on exactly that.
 */
describe('capacity evidence reads have a stable order', () => {
  class Rollback extends Error {}

  /** Runs `fn` in a transaction that is always rolled back, so the seeded data is left as it was. */
  async function inRolledBackTx(fn: (tx: Tx) => Promise<void>) {
    try {
      await db.transaction(async (tx) => {
        await fn(tx as Tx);
        throw new Rollback();
      });
    } catch (err) {
      if (!(err instanceof Rollback)) throw err; // a failed assertion, reported as itself
      return;
    }
    throw new Error('the transaction was not rolled back');
  }

  it('orders rows with the same analysis date and created_at by id, in every read', async () => {
    await inRolledBackTx(async (tx) => {
      const [target] = await raw<{ quote_id: string; item_id: string; analyst_id: string }>(
        tx,
        sql`select q.id as quote_id, qi.id as item_id, (select id from app_user order by id limit 1) as analyst_id
            from quote q join quote_item qi on qi.quote_id = q.id
            order by q.quote_number, qi.item_no limit 1`,
      );
      const { quote_id: quoteId, item_id: quoteItemId, analyst_id: analystId } = target!;

      // Two ids, saved in the opposite order to their sort order, so insert order can't stand in for it.
      const [low, high] = [uuidv7(), uuidv7()].sort();
      const row = (id: string, site: string) => ({
        id,
        quoteId,
        quoteItemId,
        site,
        assumedEffectivenessPct: 85,
        cycleTimeS: 12,
        utilizationBeforePct: 40,
        analysisDate: '2026-01-15',
        analystId,
      });
      await insertCapacityEvidence(tx, row(high!, 'ORDER-HIGH'));
      await insertCapacityEvidence(tx, row(low!, 'ORDER-LOW'));

      const [a, b] = await raw<{ created_at: string }>(
        tx,
        sql`select created_at::text from capacity_evidence where id in (${low}, ${high})`,
      );
      expect(a!.created_at).toBe(b!.created_at); // one transaction: the tie is real

      const ours = (ids: string[]) => ids.filter((id) => id === low || id === high);
      const expected = [low, high];

      for (let i = 0; i < 3; i++) {
        expect(ours((await listCapacityEvidence(tx, quoteId)).map((r) => r.id))).toEqual(expected);
        expect(
          ours((await listCapacityEvidence(tx, quoteId, quoteItemId)).map((r) => r.id)),
        ).toEqual(expected);
        expect(
          ours((await listCapacityEvidenceWithNames(tx, quoteId)).map((r) => r.row.id)),
        ).toEqual(expected);
        const state = await loadQuoteState(tx, quoteId);
        const stateRows = state!.fields.capacity_evidence as { id: string }[];
        expect(ours(stateRows.map((r) => r.id))).toEqual(expected);
      }
    });
  });
});
