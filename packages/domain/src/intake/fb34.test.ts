import { describe, expect, it } from 'vitest';

import { intakeConfigFromSources } from './config-sources';
import { evaluateIntake, inapplicableIntakeFields, INTAKE_FIELDS } from './intake';
import { isItemField, ITEM_VALUE_FIELDS } from './items';
import { outcomeCompetitor, OUTCOME_COMPETITOR_MAX_LENGTH } from '../outcome/closure';
import { REQUOTE_COPIED_FIELDS, requoteItems } from '../outcome/requote';

/**
 * FB-34 (N1201-01, N1201-02, N1201-04): the end user and the distributor or filler (one provisional
 * length setting), the channel-conflict check behind a setting that is off, and the reportable
 * "Competitor lost to". Synthetic values only.
 */

const NOW = new Date('2026-12-02T15:00:00Z');
const settings = {
  intake_required_fields: [{ field: 'sf_opportunity_id', op: 'present' }],
  intake_volume_placeholder: { values: [], roundMultiple: null },
  intake_default_request_class: 'CCQ',
  intake_allowed_request_classes: ['CCQ'],
  intake_redirect_message: 'Elsewhere.',
};
const config = (extra: Record<string, unknown> = {}) =>
  intakeConfigFromSources({ settings: { ...settings, ...extra }, lists: {} });
const base = {
  sf_opportunity_id: '006SYN000000000001',
  customer: { status: 'existing', sf_account_id: '001SYN000000000001', name: 'Synthetic Co' },
  request_class: 'CCQ',
  has_drawing_attachment: true,
};
const blocking = (values: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  evaluateIntake({ ...base, ...values }, config(extra), NOW).blocking.map(
    (b) => `${b.code}:${b.field}`,
  );

describe('FB-34 end user and distributor or filler (N1201-02)', () => {
  it('reads one limit from intake_end_user_distributor_max_length, 200 when it is missing', () => {
    expect(config().endUserDistributorMaxLength).toBe(200);
    expect(
      config({ intake_end_user_distributor_max_length: 500 }).endUserDistributorMaxLength,
    ).toBe(500);
  });

  it.each(['end_user_name', 'distributor_or_filler_name'])(
    '%s is optional and checked against the setting',
    (field) => {
      expect(blocking({})).toEqual([]);
      expect(blocking({ [field]: 'x'.repeat(200) })).toEqual([]);
      expect(blocking({ [field]: 'x'.repeat(201) })).toEqual([`INVALID_VALUE:${field}`]);
      // An Admin who raises the setting lets a longer value through (no other cap in the domain).
      expect(
        blocking({ [field]: 'x'.repeat(201) }, { intake_end_user_distributor_max_length: 400 }),
      ).toEqual([]);
      const [issue] = evaluateIntake(
        { ...base, [field]: 'Synthetic Brand Co' },
        config({ intake_end_user_distributor_max_length: 5 }),
        NOW,
      ).blocking;
      expect(issue?.message).toBe('Keep it to 5 characters');
    },
  );

  it('asks nothing about them: no "Engineering may ask" warning, no item field', () => {
    for (const f of ['end_user_name', 'distributor_or_filler_name']) {
      expect(INTAKE_FIELDS as readonly string[]).not.toContain(f);
      expect(isItemField(f)).toBe(false);
    }
    const warnings = evaluateIntake(base, config(), NOW).warnings.map((w) => w.field);
    expect(warnings).not.toContain('end_user_name');
    expect(warnings).not.toContain('distributor_or_filler_name');
  });

  it('a re-quote copies both (and the list still pins every request field it copies)', () => {
    expect(REQUOTE_COPIED_FIELDS).toContain('endUserName');
    expect(REQUOTE_COPIED_FIELDS).toContain('distributorOrFillerName');
  });
});

describe('FB-34 channel-conflict check (N1201-04), off by default', () => {
  it('is off unless the setting is exactly true', () => {
    expect(config().channelConflictCheckEnabled).toBe(false);
    expect(
      config({ intake_channel_conflict_check_enabled: false }).channelConflictCheckEnabled,
    ).toBe(false);
    expect(
      config({ intake_channel_conflict_check_enabled: 'yes' }).channelConflictCheckEnabled,
    ).toBe(false);
    expect(
      config({ intake_channel_conflict_check_enabled: true }).channelConflictCheckEnabled,
    ).toBe(true);
  });

  it('off: the answer is cleared at submit; on: it is kept', () => {
    expect(inapplicableIntakeFields({}, config())).toContain('no_channel_conflict_confirmed');
    expect(
      inapplicableIntakeFields({}, config({ intake_channel_conflict_check_enabled: true })),
    ).not.toContain('no_channel_conflict_confirmed');
  });

  it('is never required and never blocks, on or off, ticked or not', () => {
    const on = { intake_channel_conflict_check_enabled: true };
    for (const answer of [null, false, true]) {
      expect(blocking({ no_channel_conflict_confirmed: answer })).toEqual([]);
      expect(blocking({ no_channel_conflict_confirmed: answer }, on)).toEqual([]);
    }
  });

  it('is an item field (issues route to the item) but not mirrored onto the quote', () => {
    expect(isItemField('no_channel_conflict_confirmed')).toBe(true);
    expect(ITEM_VALUE_FIELDS as readonly string[]).not.toContain('no_channel_conflict_confirmed');
  });

  it('a re-quote does not copy the answer (requoteItems)', () => {
    let n = 0;
    const items = requoteItems(
      [
        {
          key: 'old-1',
          ownDrawingIds: [],
          linkedDrawingIds: [],
          fields: { key: 'old-1', label: 'Bottle A', noChannelConflictConfirmed: true },
        },
        {
          key: 'old-2',
          ownDrawingIds: [],
          linkedDrawingIds: [],
          fields: { key: 'old-2', label: 'Bottle B', noChannelConflictConfirmed: false },
        },
      ],
      () => `new-${++n}`,
    );
    expect(items).toEqual([
      { label: 'Bottle A', key: 'new-1' },
      { label: 'Bottle B', key: 'new-2' },
    ]);
    for (const item of items) expect(item).not.toHaveProperty('noChannelConflictConfirmed');
  });
});

describe('FB-34 "Competitor lost to" (N1201-01)', () => {
  it('is written only for a Lost closure, trimmed and capped; a blank is null', () => {
    expect(outcomeCompetitor('lost', '  Synthetic Rival Inc  ')).toBe('Synthetic Rival Inc');
    expect(outcomeCompetitor('lost', 'x'.repeat(250))).toHaveLength(OUTCOME_COMPETITOR_MAX_LENGTH);
    expect(outcomeCompetitor('lost', '   ')).toBeNull();
    expect(outcomeCompetitor('lost', undefined)).toBeNull();
    expect(outcomeCompetitor('lost', 42)).toBeNull();
    for (const closeAs of ['awarded', 'expired', 'declined', 'redirected', null, undefined]) {
      expect(outcomeCompetitor(closeAs, 'Synthetic Rival Inc')).toBeNull();
    }
  });
});
