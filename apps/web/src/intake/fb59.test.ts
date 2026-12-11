import type { IntakeDraftData, PublicConfigResponse } from '@ccq/contracts';
import { describe, expect, it } from 'vitest';

import { FLEXIBLE_PACKAGING_NOTES_LABEL, issueLabel, issueTextIn, wizardConfig } from './model';

/**
 * FB-59 (N1210-20): a missing packaging note is named as the field is. For "Customer accepts several"
 * the field asks for the ways the customer will take it, so the issue says so; for Other it keeps the
 * customer-specified packaging wording. Synthetic values only.
 */

const entry = (code: string, label: string, meta: Record<string, unknown> = {}) => ({
  code,
  label,
  sort: 10,
  meta,
});

const config: PublicConfigResponse = {
  stages: [],
  gates: [],
  outcomes: [],
  reasonCodes: [],
  tiers: [],
  retiredValues: {},
  valueLists: {
    request_class: [entry('CCQ', 'CCQ')],
    packaging_type: [
      entry('BULK', 'Bulk'),
      entry('OTHER', 'Other', { freeText: true }),
      entry('FLEXIBLE', 'Customer accepts several', { freeText: true, flexible: true }),
    ],
  },
  settings: {
    intake_required_fields: [],
    intake_volume_placeholder: { values: [], roundMultiple: null },
    intake_default_request_class: 'CCQ',
    intake_allowed_request_classes: ['CCQ'],
    intake_redirect_message: 'Stock stays in the pricing application.',
    intake_min_spec_fields: [],
    intake_field_help: {},
    intake_description_template: '{container_size} {product_family}',
  },
};
const cfg = wizardConfig(config)!;
const missingNote = {
  code: 'MISSING_FIELD',
  field: 'packaging_notes',
  message: 'Required',
} as const;
const draft = (packagingType: string) => ({ packagingType }) as unknown as IntakeDraftData;

describe('FB-59: the packaging note issue is named as its field', () => {
  it('"Customer accepts several": the ways the customer will take it', () => {
    expect(issueTextIn(draft('FLEXIBLE'), cfg)(missingNote)).toBe(
      `${FLEXIBLE_PACKAGING_NOTES_LABEL} is required`,
    );
    expect(issueLabel(missingNote, { cfg, packagingType: 'FLEXIBLE' })).toBe(
      'Ways the customer will take it',
    );
  });

  it('Other, or no config: the customer-specified packaging, as before', () => {
    expect(issueTextIn(draft('OTHER'), cfg)(missingNote)).toBe(
      'Customer-specified packaging (describe) is required',
    );
    expect(issueTextIn(draft('FLEXIBLE'))(missingNote)).toBe(
      'Customer-specified packaging (describe) is required',
    );
  });
});
