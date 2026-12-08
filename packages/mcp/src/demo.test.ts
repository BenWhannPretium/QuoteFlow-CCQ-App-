import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { BOTTLE, buildPdf, DRAWING_FILE } from '../demo/make-drawing';
import { DEMO_DRAWING, DEMO_OPPORTUNITY_NAME, EMAIL_VALUES } from '../demo/rehearse';

/** MCP-05: the demo's made-up files, and that they match each other and the synthetic seed. */
const file = (name: string) => fileURLToPath(new URL(`../demo/files/${name}`, import.meta.url));
const email = readFileSync(file('rfq-email.txt'), 'utf8');
const drawing = readFileSync(file(DEMO_DRAWING));
const sfFixture = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../../integrations/src/salesforce/fixtures/synthetic.json', import.meta.url),
    ),
    'utf8',
  ),
) as {
  opportunities: {
    Id: string;
    Name: string;
    Account: { Name: string } | null;
    Ship_to_Locations__c: string | null;
  }[];
};

const NUMBER = (n: number) => n.toLocaleString('en-US');

describe('the demo email', () => {
  it('is about 250 words, marked as a sample, from example.com addresses only', () => {
    const words = email.split(/\s+/).filter(Boolean).length;
    expect(words).toBeGreaterThanOrEqual(200);
    expect(words).toBeLessThanOrEqual(300);
    expect(email).toContain('SAMPLE: made-up email');
    const addresses = email.match(/[\w.+-]+@[\w.-]+/g) ?? [];
    expect(addresses.length).toBeGreaterThan(0);
    for (const a of addresses) expect(a).toMatch(/@example\.com$/);
  });

  it('refers to an opportunity and account the synthetic seed creates', () => {
    const matches = sfFixture.opportunities.filter((o) => o.Name.includes(DEMO_OPPORTUNITY_NAME));
    expect(matches).toHaveLength(1);
    const opportunity = matches[0]!;
    expect(email).toContain(`"${DEMO_OPPORTUNITY_NAME}"`);
    expect(opportunity.Account?.Name).toBe('Beahan and Sons (synthetic)');
    expect(email).toContain(opportunity.Account!.Name);
    expect(opportunity.Ship_to_Locations__c).toBe(
      `${EMAIL_VALUES.shipTo.city}, ${EMAIL_VALUES.shipTo.state}`,
    );
  });

  it('states every value the rehearsal fills', () => {
    const i = EMAIL_VALUES.item;
    expect(email).toContain(`Height ${i.heightMm} mm`);
    expect(email).toContain(`${i.widthOrDiameterMm} mm square`);
    expect(email).toContain(`weight ${i.gramWeightG} grams`);
    expect(email).toContain(`${i.neckDiameter}-${i.neckFinishType} neck`);
    expect(email).toContain(`${i.pcrLevel}% post-consumer`);
    expect(email).toContain(`${NUMBER(i.estAnnualVolume)} bottles a year`);
    expect(email).toContain('16 oz');
    expect(email).toContain('HDPE');
    expect(email).toContain('15 September 2027');
    expect(email).toContain('30 April 2027');
    expect(email).toContain(`${EMAIL_VALUES.shipTo.city}, ${EMAIL_VALUES.shipTo.state}`);
    expect(EMAIL_VALUES.quoteNeededBy).toBe('2027-04-30');
    expect(i.productNeededBy).toBe('2027-09-15');
  });

  it('leaves two things for the assistant to ask: the cycle time is absent and the colour is two shades', () => {
    expect(email).not.toMatch(/\bcycle[ -]time/i);
    expect(email).toMatch(/natural and a stock white/);
    // The rehearsal must not fill the colour either.
    expect(Object.keys(EMAIL_VALUES.item)).not.toContain('colorType');
  });
});

describe('the demo drawing', () => {
  it('is a one-page PDF marked as a sample, and what make-drawing.ts writes', () => {
    const text = drawing.toString('latin1');
    expect(drawing.subarray(0, 1024).toString('latin1')).toContain('%PDF-');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/Count 1');
    expect(text).toContain('SAMPLE: not a real part');
    expect(DRAWING_FILE.replace(/\\/g, '/')).toMatch(/demo\/files\/sample-bottle-drawing\.pdf$/);
    expect(drawing.equals(buildPdf())).toBe(true);
  });

  it('shows the same bottle as the email', () => {
    const text = drawing.toString('latin1');
    expect(BOTTLE).toMatchObject({
      heightMm: EMAIL_VALUES.item.heightMm,
      squareMm: EMAIL_VALUES.item.widthOrDiameterMm,
      weightG: EMAIL_VALUES.item.gramWeightG,
    });
    expect(text).toContain(`${BOTTLE.heightMm} mm`);
    expect(text).toContain(`${BOTTLE.squareMm} mm square`);
    expect(text).toContain(`WEIGHT: ${BOTTLE.weightG} g`);
    expect(text).toContain('28-410');
  });
});
