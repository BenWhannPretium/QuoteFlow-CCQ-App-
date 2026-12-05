import { describe, expect, it } from 'vitest';

import { makeActor, makeQuote } from '../test-utils';
import {
  FINANCE_READS_COSTING_WORKBOOK_SEED,
  canReadAttachmentKind,
  canReadModelSummaryKind,
  parseFinanceReadsCostingWorkbook,
} from './attachment-access';
import { COMMERCIAL_ATTACHMENT_KINDS, PAYBACK_ATTACHMENT_KINDS } from './sensitivity';
import { ATTACHMENT_KINDS } from '../attachments/file-types';
import { HANDOFF_ROLES, ROLES } from '../types/roles';

/**
 * FB-42 (N1204-11; Ben, 2026-12-04, from Bailey Schmitt's ask): which files and model summaries each role
 * reads. Finance: its payback model and its summary, the costing workbook (file only) while
 * `finance_reads_costing_workbook` is on, nothing commercial else. Every other role: exactly as before.
 */
const quoting = makeQuote('QUOTING');
const awarded = makeQuote('AWARDED');
const ON = { financeReadsCostingWorkbook: true };
const OFF = { financeReadsCostingWorkbook: false };
const NON_FINANCE = ROLES.filter((r) => r !== 'Finance');

describe('the commercial file kinds', () => {
  it('are the price table, the offer letter and the costing workbook; the payback model is roi.read', () => {
    expect([...COMMERCIAL_ATTACHMENT_KINDS]).toEqual(['cost_model', 'price_table', 'offer_letter']);
    expect([...PAYBACK_ATTACHMENT_KINDS]).toEqual(['roi_model']);
    for (const kind of [...COMMERCIAL_ATTACHMENT_KINDS, ...PAYBACK_ATTACHMENT_KINDS]) {
      expect(ATTACHMENT_KINDS as readonly string[]).toContain(kind);
    }
  });

  it('the setting is seeded on and reads only a boolean', () => {
    expect(FINANCE_READS_COSTING_WORKBOOK_SEED).toBe(true);
    expect(parseFinanceReadsCostingWorkbook(false)).toBe(false);
    expect(parseFinanceReadsCostingWorkbook(true)).toBe(true);
    expect(parseFinanceReadsCostingWorkbook('false')).toBe(true);
    expect(parseFinanceReadsCostingWorkbook(undefined)).toBe(true);
  });
});

describe('canReadAttachmentKind', () => {
  it('Finance: the payback model; the costing workbook only while the setting is on; nothing else commercial', () => {
    const finance = makeActor('Finance');
    expect(canReadAttachmentKind(finance, 'roi_model', quoting, ON)).toBe(true);
    expect(canReadAttachmentKind(finance, 'roi_model', quoting, OFF)).toBe(true);
    expect(canReadAttachmentKind(finance, 'cost_model', quoting, ON)).toBe(true);
    expect(canReadAttachmentKind(finance, 'cost_model', quoting, OFF)).toBe(false);
    for (const settings of [ON, OFF]) {
      expect(canReadAttachmentKind(finance, 'price_table', quoting, settings)).toBe(false);
      expect(canReadAttachmentKind(finance, 'offer_letter', quoting, settings)).toBe(false);
    }
  });

  it('every other kind keeps quote.read, for every role', () => {
    const plain = ATTACHMENT_KINDS.filter(
      (k) => !COMMERCIAL_ATTACHMENT_KINDS.includes(k) && !PAYBACK_ATTACHMENT_KINDS.includes(k),
    );
    for (const role of ROLES) {
      for (const kind of plain) {
        expect(canReadAttachmentKind(makeActor(role), kind, quoting, OFF), `${role} ${kind}`).toBe(
          true,
        );
      }
    }
  });

  it.each(NON_FINANCE)('%s reads every kind, whatever the setting (nothing changes)', (role) => {
    // The hand-off roles read a quote only from the award on; there they read every file, as before.
    const quote = HANDOFF_ROLES.includes(role) ? awarded : quoting;
    for (const kind of ATTACHMENT_KINDS) {
      for (const settings of [ON, OFF]) {
        expect(canReadAttachmentKind(makeActor(role), kind, quote, settings), kind).toBe(true);
      }
    }
  });

  it('a Finance user who also holds a role that sees the figures reads everything (union)', () => {
    const both = makeActor(['Finance', 'PricingLead']);
    for (const kind of ATTACHMENT_KINDS) {
      expect(canReadAttachmentKind(both, kind, quoting, OFF), kind).toBe(true);
    }
  });

  it('a hand-off role outside its stages reads no commercial or payback file', () => {
    for (const role of HANDOFF_ROLES) {
      for (const kind of [...COMMERCIAL_ATTACHMENT_KINDS, ...PAYBACK_ATTACHMENT_KINDS]) {
        expect(canReadAttachmentKind(makeActor(role), kind, quoting, ON), `${role} ${kind}`).toBe(
          false,
        );
      }
    }
  });
});

describe('canReadModelSummaryKind', () => {
  it('Finance: the payback summary only, never the costing or price-table figures', () => {
    const finance = makeActor('Finance');
    expect(canReadModelSummaryKind(finance, 'roi_model', quoting)).toBe(true);
    expect(canReadModelSummaryKind(finance, 'cost_model', quoting)).toBe(false);
    expect(canReadModelSummaryKind(finance, 'price_table', quoting)).toBe(false);
  });

  it.each(NON_FINANCE)('%s reads every summary (nothing changes)', (role) => {
    const quote = HANDOFF_ROLES.includes(role) ? awarded : quoting;
    for (const kind of ['cost_model', 'roi_model', 'price_table']) {
      expect(canReadModelSummaryKind(makeActor(role), kind, quote), kind).toBe(true);
    }
  });
});
