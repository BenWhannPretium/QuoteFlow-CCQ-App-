import { describe, expect, it } from 'vitest';

import { intakeConfigFromSources, INTAKE_SETTING_KEYS } from './config-sources';
import { evaluateIntake, inapplicableIntakeFields } from './intake';
import {
  INTAKE_RESIN_BLEND_MAX_ROWS_SEED,
  isResinBlend,
  parseIntakeResinBlendMaxRows,
  resinBlendChoiceCodes,
  resinBlendIssues,
  resinBlendPartCodes,
  resinBlendText,
  resinBlendTotal,
  resinBlendTotalMessage,
  resinDisplayText,
  storedResinBlend,
} from './resin-blend';
import { matchCodeExact, matchCodeLoose } from './sf-prefill';
import { ASSIGNMENT_RULES_SEED, suggestEngineer } from '../engineering/assignment-rules';

/**
 * FB-51 (N1209-06): "Blend of resins" (value-list meta `blend`) with percent-and-resin rows: two or more,
 * at most `intake_resin_blend_max_rows` (seeded 4), each resin once and from the Resin list without a
 * blend choice, Other or MDPE (`blendPart: false`), whole percents totalling 100.
 */

const NOW = new Date('2026-12-10T15:00:00Z');
const RESINS = [
  { code: 'PET', label: 'PET', meta: {} },
  { code: 'HDPE', label: 'HDPE', meta: {} },
  { code: 'PP', label: 'PP', meta: {} },
  { code: 'LDPE', label: 'LDPE', meta: {} },
  { code: 'PS', label: 'PS', meta: {} },
  { code: 'MDPE', label: 'MDPE (HDPE / LDPE blend)', meta: { blendPart: false } },
  { code: 'BLEND', label: 'Blend of resins', meta: { blend: true } },
  { code: 'OTHER', label: 'Other', meta: { freeText: true } },
];
const settings = (max: unknown = 4) => ({
  intake_required_fields: [{ field: 'resin', op: 'present' }],
  intake_volume_placeholder: { values: [], roundMultiple: null },
  intake_default_request_class: 'CCQ',
  intake_allowed_request_classes: ['CCQ'],
  intake_redirect_message: 'Elsewhere.',
  intake_resin_blend_max_rows: max,
});
const config = (max: unknown = 4) =>
  intakeConfigFromSources({ settings: settings(max), lists: { resin: RESINS } });
const blend = (...rows: [string | null, number | null][]) =>
  rows.map(([resin, pct]) => ({ resin, pct }));
const issues = (rows: unknown, resin = 'BLEND', max: unknown = 4) =>
  resinBlendIssues({ resin, resin_blend: rows }, config(max)).map((i) => i.message);

describe('the config (N1209-06)', () => {
  it('reads the blend choice, the resins a row may pick and the most rows from config', () => {
    expect(resinBlendChoiceCodes(RESINS)).toEqual(['BLEND']);
    // Not the blend choice, not Other, not MDPE (a blend in itself).
    expect(resinBlendPartCodes(RESINS)).toEqual(['PET', 'HDPE', 'PP', 'LDPE', 'PS']);
    const c = config();
    expect(c.resinBlendCodes).toEqual(['BLEND']);
    expect(c.resinBlendMaxRows).toBe(4);
    expect(INTAKE_SETTING_KEYS).toContain('intake_resin_blend_max_rows');
  });

  it('the most rows: the seed is 4; an unreadable setting falls back to it; 2 to 10', () => {
    expect(INTAKE_RESIN_BLEND_MAX_ROWS_SEED).toBe(4);
    expect(parseIntakeResinBlendMaxRows(6)).toBe(6);
    for (const bad of [1, 11, 2.5, '4', null, undefined]) {
      expect(parseIntakeResinBlendMaxRows(bad)).toBe(4);
    }
  });

  it('no blend entry on the list: nothing is a blend (the rows are never asked)', () => {
    const c = intakeConfigFromSources({
      settings: settings(),
      lists: { resin: RESINS.slice(0, 5) },
    });
    expect(isResinBlend('BLEND', c)).toBe(false);
    expect(resinBlendIssues({ resin: 'BLEND', resin_blend: [] }, c)).toEqual([]);
  });
});

describe('the rows (N1209-06)', () => {
  it('50% HDPE and 50% LDPE is a complete blend', () => {
    expect(issues(blend(['HDPE', 50], ['LDPE', 50]))).toEqual([]);
    expect(issues(blend(['HDPE', 40], ['LDPE', 35], ['PP', 25]))).toEqual([]);
  });

  it('at least two rows', () => {
    expect(issues([])).toContain('Give each resin in the blend and its share: at least two resins');
    expect(issues(blend(['HDPE', 100]))).toContain(
      'Give each resin in the blend and its share: at least two resins',
    );
  });

  it('at most the setting', () => {
    const five = blend(['PET', 20], ['HDPE', 20], ['PP', 20], ['LDPE', 20], ['PS', 20]);
    expect(issues(five)).toContain('A blend can have at most 4 resins');
    expect(issues(five, 'BLEND', 5)).toEqual([]);
  });

  it('the same resin twice is refused', () => {
    expect(issues(blend(['HDPE', 50], ['HDPE', 50]))).toContain('Each resin once in the blend');
  });

  it('the excluded resins are refused: the blend choice, Other and MDPE', () => {
    for (const code of ['BLEND', 'OTHER', 'MDPE', 'NOT_A_RESIN']) {
      expect(issues(blend([code, 50], ['LDPE', 50])), code).toContain(
        'A blend row takes a resin from the list (not a blend or Other)',
      );
    }
  });

  it('a row without a resin or a whole percent from 1 to 99 is refused', () => {
    expect(issues(blend([null, 50], ['LDPE', 50]))).toContain(
      'Pick a resin for each row of the blend',
    );
    for (const pct of [null, 0, 100]) {
      expect(issues(blend(['HDPE', pct], ['LDPE', 50])), String(pct)).toContain(
        'Give each share as a whole percent from 1 to 99',
      );
    }
  });

  it('the percents must total exactly 100, and the message says what is missing', () => {
    expect(issues(blend(['HDPE', 50], ['LDPE', 30]))).toContain(
      'The blend adds up to 80%. Add 20%.',
    );
    expect(issues(blend(['HDPE', 60], ['LDPE', 50]))).toContain(
      'The blend adds up to 110%. Take off 10%.',
    );
    expect(resinBlendTotal(blend(['HDPE', 50], ['LDPE', null]))).toBe(50);
    expect(resinBlendTotalMessage(100)).toBeNull();
  });

  it('any other resin: no rule, and the rows are cleared', () => {
    const rows = blend(['HDPE', 50], ['LDPE', 30]);
    expect(issues(rows, 'HDPE')).toEqual([]);
    expect(storedResinBlend('HDPE', rows, config())).toEqual([]);
    expect(inapplicableIntakeFields({ resin: 'HDPE' }, config())).toContain('resin_blend');
    expect(inapplicableIntakeFields({ resin: 'BLEND' }, config())).not.toContain('resin_blend');
  });

  it('a blend stores its rows in the KAM order, blank rows dropped', () => {
    expect(
      storedResinBlend('BLEND', blend(['LDPE', 30], [null, null], ['HDPE', 70]), config()),
    ).toEqual([
      { resin: 'LDPE', pct: 30 },
      { resin: 'HDPE', pct: 70 },
    ]);
  });
});

describe('at submit (evaluateIntake)', () => {
  const base = { resin: 'BLEND', has_drawing_attachment: true };
  it('an incomplete blend blocks the submit; a complete one does not', () => {
    const stopped = evaluateIntake(
      { ...base, resin_blend: blend(['HDPE', 50], ['LDPE', 30]) },
      config(),
      NOW,
    );
    expect(stopped.ready).toBe(false);
    expect(stopped.blocking.find((i) => i.field === 'resin_blend')?.message).toBe(
      'The blend adds up to 80%. Add 20%.',
    );
    const ok = evaluateIntake(
      { ...base, resin_blend: blend(['HDPE', 50], ['LDPE', 50]) },
      config(),
      NOW,
    );
    expect(ok.blocking.filter((i) => i.field === 'resin_blend')).toEqual([]);
  });

  it('a multi-item intake names the item whose blend is incomplete', () => {
    const result = evaluateIntake(
      {
        has_drawing_attachment: true,
        items: [
          { label: 'Jug', resin: 'HDPE', resin_blend: [] },
          { label: 'Tub', resin: 'BLEND', resin_blend: blend(['HDPE', 50]) },
        ],
      },
      config(),
      NOW,
    );
    const issue = result.blocking.find((i) => i.field === 'resin_blend');
    expect(issue?.item).toBe(2);
    expect(issue?.message).toMatch(/^Item 2 \(Tub\): /);
  });
});

describe('everything that reads a resin (N1209-06 C)', () => {
  const labelOf = (code: string) => RESINS.find((r) => r.code === code)?.label ?? code;
  it('shows the readable blend, never the blend choice alone', () => {
    const rows = [
      { resin: 'HDPE', pct: 50 },
      { resin: 'LDPE', pct: 50 },
    ];
    expect(resinBlendText(rows, labelOf)).toBe('50% HDPE, 50% LDPE');
    expect(resinDisplayText('BLEND', rows, labelOf)).toBe('50% HDPE, 50% LDPE');
    expect(resinDisplayText('HDPE', [], labelOf)).toBe('HDPE');
    expect(resinDisplayText(null, [], labelOf)).toBeNull();
  });

  it('the Salesforce prefill never maps to the blend choice', () => {
    const entries = RESINS.map((r) => ({
      code: r.code,
      label: r.label,
      freeText: r.meta.freeText === true,
      blend: r.meta.blend === true,
    }));
    expect(matchCodeLoose(entries, 'Blend of resins')).toBeNull();
    expect(matchCodeLoose(entries, 'blend')).toBeNull();
    expect(matchCodeExact(entries, 'BLEND')).toBeNull();
    expect(matchCodeLoose(entries, 'hdpe')).toBe('HDPE');
  });

  it('engineer assignment does not treat a blend as a particular resin', () => {
    // The seed routes PET and the polyolefins by resin; no rule names the blend choice.
    const resinRules = ASSIGNMENT_RULES_SEED.rules.filter((r) => r.resins.length > 0);
    expect(resinRules.length).toBeGreaterThan(0);
    for (const rule of resinRules) expect(rule.resins).not.toContain('BLEND');
    // A resin rule matches HDPE, not a blend of HDPE and LDPE (synthetic engineer).
    const rules = {
      rules: [
        {
          processTypes: [],
          resins: ['HDPE', 'LDPE'],
          engineerName: 'Synthetic Engineer',
          engineerUserId: null,
          note: null,
        },
      ],
    };
    const people = [{ id: 'u-1', displayName: 'Synthetic Engineer' }];
    expect(suggestEngineer(rules, { processType: null, resin: 'HDPE' }, people)?.userId).toBe(
      'u-1',
    );
    expect(suggestEngineer(rules, { processType: null, resin: 'BLEND' }, people)).toBeNull();
  });
});
