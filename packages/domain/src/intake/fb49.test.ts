import { describe, expect, it } from 'vitest';

import { intakeConfigFromSources, INTAKE_SETTING_KEYS } from './config-sources';
import {
  customerIsDistributor,
  distributorForcedByList,
  distributorIssues,
  INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SEED,
  intakeDistributorAccountIdsSchema,
  isListedDistributor,
  parseIntakeDistributorAccountIds,
} from './distributor';
import { evaluateIntake } from './intake';
import { REQUOTE_COPIED_FIELDS, requoteRequestFields } from '../outcome/requote';

/**
 * FB-49 (N1209-05): a distributor customer needs the end user. The flag is the KAM's box, or an account
 * on `intake_distributor_account_ids` (seeded empty). Synthetic ids only.
 */

const NOW = new Date('2026-12-10T15:00:00Z');
const LISTED = '001SYN00000DIST042';
const UNLISTED = '001SYN00000CUST001';
const settings = (ids: unknown = []) => ({
  intake_required_fields: [{ field: 'sf_opportunity_id', op: 'present' }],
  intake_volume_placeholder: { values: [], roundMultiple: null },
  intake_default_request_class: 'CCQ',
  intake_allowed_request_classes: ['CCQ'],
  intake_redirect_message: 'Elsewhere.',
  intake_distributor_account_ids: ids,
});
const config = (ids: unknown = []) =>
  intakeConfigFromSources({ settings: settings(ids), lists: {} });
const values = (accountId: string, more: Record<string, unknown> = {}) => ({
  sf_opportunity_id: '006SYN000000000001',
  customer: { status: 'existing', sf_account_id: accountId, name: 'Synthetic Co' },
  request_class: 'CCQ',
  has_drawing_attachment: true,
  ...more,
});
const endUserIssue = (v: Record<string, unknown>, ids: unknown = []) =>
  evaluateIntake(v, config(ids), NOW).blocking.filter((i) => i.field === 'end_user_name');

describe('FB-49 the setting', () => {
  it('is seeded empty and read by the intake config', () => {
    expect(INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SEED).toEqual([]);
    expect(INTAKE_SETTING_KEYS).toContain('intake_distributor_account_ids');
    expect(config().distributorAccountIds).toEqual([]);
    expect(config([LISTED]).distributorAccountIds).toEqual([LISTED.slice(0, 15)]);
  });

  it('the Admin may store 15- or 18-character ids, each once', () => {
    expect(intakeDistributorAccountIdsSchema.safeParse([]).success).toBe(true);
    expect(intakeDistributorAccountIdsSchema.safeParse([LISTED, '001SYN000000099']).success).toBe(
      true,
    );
    expect(intakeDistributorAccountIdsSchema.safeParse(['not an id']).success).toBe(false);
    expect(intakeDistributorAccountIdsSchema.safeParse(['001SYN0000000000421']).success).toBe(
      false,
    );
    expect(intakeDistributorAccountIdsSchema.safeParse(LISTED).success).toBe(false);
    // The same account in its 15- and 18-character forms is one account.
    expect(intakeDistributorAccountIdsSchema.safeParse([LISTED, LISTED.slice(0, 15)]).success).toBe(
      false,
    );
  });

  it('an unreadable value lists no account (it never marks every customer)', () => {
    expect(parseIntakeDistributorAccountIds(undefined)).toEqual([]);
    expect(parseIntakeDistributorAccountIds(LISTED)).toEqual([]);
    expect(parseIntakeDistributorAccountIds([42, '', 'x', LISTED, LISTED])).toEqual([
      LISTED.slice(0, 15),
    ]);
  });

  it('matches an account on its 15-character form, either side', () => {
    expect(isListedDistributor(LISTED, [LISTED.slice(0, 15)])).toBe(true);
    expect(isListedDistributor(LISTED.slice(0, 15), [LISTED])).toBe(true);
    expect(isListedDistributor(UNLISTED, [LISTED])).toBe(false);
    expect(isListedDistributor(null, [LISTED])).toBe(false);
    expect(isListedDistributor('', [LISTED])).toBe(false);
  });
});

describe('FB-49 the flag', () => {
  it('a listed account forces it; an unlisted one leaves it to the KAM', () => {
    const cfg = { distributorAccountIds: [LISTED] };
    const listed = { customer: { sf_account_id: LISTED } };
    expect(distributorForcedByList(listed, cfg)).toBe(true);
    expect(customerIsDistributor({ ...listed, customer_is_distributor: false }, cfg)).toBe(true);
    const unlisted = { customer: { sf_account_id: UNLISTED } };
    expect(distributorForcedByList(unlisted, cfg)).toBe(false);
    expect(customerIsDistributor(unlisted, cfg)).toBe(false);
    expect(customerIsDistributor({ ...unlisted, customer_is_distributor: true }, cfg)).toBe(true);
  });
});

describe('FB-49 the rule', () => {
  it('the end user is required only while the customer is a distributor', () => {
    expect(endUserIssue(values(UNLISTED))).toEqual([]);
    expect(endUserIssue(values(UNLISTED, { customer_is_distributor: false }))).toEqual([]);
    expect(endUserIssue(values(UNLISTED, { customer_is_distributor: true }))).toEqual([
      expect.objectContaining({ code: 'MISSING_FIELD', field: 'end_user_name' }),
    ]);
    expect(
      endUserIssue(
        values(UNLISTED, { customer_is_distributor: true, end_user_name: 'Synthetic Brand' }),
      ),
    ).toEqual([]);
  });

  it('a blank or spaces-only end user blocks', () => {
    for (const blank of ['', '   ', null]) {
      expect(
        distributorIssues(
          { customer_is_distributor: true, end_user_name: blank },
          { distributorAccountIds: [] },
        ),
      ).toHaveLength(1);
    }
  });

  it('a listed account needs the end user even with the box unticked', () => {
    expect(endUserIssue(values(LISTED, { customer_is_distributor: false }), [LISTED])).toHaveLength(
      1,
    );
    expect(endUserIssue(values(LISTED, { end_user_name: 'Synthetic Brand' }), [LISTED])).toEqual(
      [],
    );
    // The same account, not listed: nothing changes.
    expect(endUserIssue(values(LISTED))).toEqual([]);
  });

  it('the setting empty changes nothing: an intake that submitted before still submits', () => {
    const v = values(UNLISTED);
    expect(evaluateIntake(v, config(), NOW).blocking).toEqual(
      evaluateIntake(v, config([]), NOW).blocking,
    );
    expect(evaluateIntake(v, config(), NOW).ready).toBe(true);
  });

  it('a multi-item intake reports it once, at the request level', () => {
    const v = values(UNLISTED, {
      customer_is_distributor: true,
      items: [{ key: 'a' }, { key: 'b' }],
    });
    const issues = evaluateIntake(v, config(), NOW).blocking.filter(
      (i) => i.field === 'end_user_name',
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).not.toHaveProperty('item');
  });
});

describe('FB-49 a re-quote', () => {
  it('copies the flag and the end user', () => {
    expect(REQUOTE_COPIED_FIELDS).toContain('customerIsDistributor');
    expect(
      requoteRequestFields({ customerIsDistributor: true, endUserName: 'Synthetic Brand' }),
    ).toMatchObject({ customerIsDistributor: true, endUserName: 'Synthetic Brand' });
  });
});
