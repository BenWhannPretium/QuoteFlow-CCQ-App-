import type { PublicConfigResponse, QuoteIntakeFacts } from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import { duplicateItem, FIELD_META, wizardConfig } from './model';
import { intakeFactItems } from '../components/intake/IntakeFacts';

/**
 * FB-34 (N1201-02, N1201-04): the wizard side of the end user / distributor or filler and of the
 * channel-conflict check (provisional, off by default). Synthetic values only.
 */

const KEY_1 = '0193f2a0-0000-4000-8000-000000000001';

const config = (settings: Record<string, unknown> = {}): PublicConfigResponse => ({
  stages: [],
  gates: [],
  outcomes: [],
  reasonCodes: [],
  tiers: [],
  valueLists: {},
  settings: {
    intake_required_fields: [],
    intake_volume_placeholder: { values: [], roundMultiple: null },
    intake_default_request_class: 'CCQ',
    intake_allowed_request_classes: ['CCQ'],
    intake_redirect_message: 'Elsewhere.',
    ...settings,
  },
});

describe('FB-34 wizard config', () => {
  it('the channel-conflict check is off unless the setting is on', () => {
    expect(wizardConfig(config())!.intake.channelConflictCheckEnabled).toBe(false);
    expect(
      wizardConfig(config({ intake_channel_conflict_check_enabled: true }))!.intake
        .channelConflictCheckEnabled,
    ).toBe(true);
  });

  it('the end user / distributor limit comes from its setting (200 when missing)', () => {
    expect(wizardConfig(config())!.intake.endUserDistributorMaxLength).toBe(200);
    expect(
      wizardConfig(config({ intake_end_user_distributor_max_length: 80 }))!.intake
        .endUserDistributorMaxLength,
    ).toBe(80);
  });

  it('names the fields on the steps that hold them', () => {
    expect(FIELD_META.end_user_name).toEqual({ label: 'End user', step: 2 });
    expect(FIELD_META.distributor_or_filler_name).toEqual({
      label: 'Distributor or filler',
      step: 2,
    });
    expect(FIELD_META.no_channel_conflict_confirmed?.step).toBe(3);
  });
});

describe('FB-34 duplicating an item', () => {
  it('does not copy the channel-conflict answer (a different product needs its own check)', () => {
    for (const answer of [true, false, null]) {
      const copy = duplicateItem(
        { key: KEY_1, label: '16 oz bottle', resin: 'HDPE', noChannelConflictConfirmed: answer },
        [],
      );
      expect(copy).not.toHaveProperty('noChannelConflictConfirmed');
      expect(copy).toMatchObject({ label: '16 oz bottle (copy)', resin: 'HDPE' });
    }
  });
});

const facts = (over: Partial<QuoteIntakeFacts> = {}) =>
  ({
    decorationTypes: [],
    resinCustomerSpecified: false,
    modifyExistingMold: false,
    returnableDunnage: false,
    channelConflictChecks: [],
    endUserName: null,
    distributorOrFillerName: null,
    ...over,
  }) as unknown as QuoteIntakeFacts;
const row = (f: QuoteIntakeFacts, id: string) => intakeFactItems({}, f).find((i) => i.id === id);

describe('FB-34 intake facts', () => {
  it('show the end user and the distributor or filler (empty rows have no value)', () => {
    expect(row(facts(), 'end-user')?.value).toBeNull();
    expect(row(facts(), 'distributor-or-filler')?.value).toBeNull();
    expect(row(facts({ endUserName: 'Synthetic Brand' }), 'end-user')?.label).toBe('End user');
    expect(row(facts({ endUserName: 'Synthetic Brand' }), 'end-user')?.value).not.toBeNull();
  });

  it('show the channel-conflict answer only when the server sends one (the check is on)', () => {
    expect(row(facts(), 'channel-conflict')).toBeUndefined();
    expect(
      row(
        facts({ channelConflictChecks: [{ itemNo: 1, name: 'Item 1', confirmed: false }] }),
        'channel-conflict',
      )?.label,
    ).toBe('No channel conflict confirmed');
  });
});
