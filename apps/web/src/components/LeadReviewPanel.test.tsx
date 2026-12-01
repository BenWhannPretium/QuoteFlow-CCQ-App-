import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { StillNeeded } from './LeadReviewPanel';

/**
 * EL-04 / EN-12 (UAT run 1): the red "Still needed" lists on the Engineering tab (the lead's "Your
 * decision" and the engineer's submit box) name the item each missing field belongs to on a quote with
 * more than one item. Quote-level lines stay unprefixed; a one-item quote reads as before.
 */
const render = (items: { field: string; message: string }[]) =>
  renderToStaticMarkup(
    <StillNeeded
      intro="Still needed before this quote can move forward:"
      items={items}
      testId="x"
    />,
  );

const lines = (html: string) => [...html.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);

describe('StillNeeded', () => {
  it('names the item on each per-item line of a multi-item quote', () => {
    const html = render([
      { field: 'process_type', message: 'Item 3 (UAT-B HDPE v3): Process & machine type' },
      { field: 'machine_type', message: 'Item 3 (UAT-B HDPE v3): Process & machine type' },
      { field: 'cavitation', message: 'Item 2 (24 oz bottle): Cavitation' },
      { field: 'cavitation', message: 'Item 3 (UAT-B HDPE v3): Cavitation' },
      {
        field: 'equipment_bom_on_file',
        message: 'The equipment BOM uploaded on the Engineering tab',
      },
    ]);
    expect(lines(html)).toEqual([
      'The equipment BOM uploaded on the Engineering tab',
      'Item 2 (24 oz bottle): Cavitation',
      'Item 3 (UAT-B HDPE v3): Process &amp; machine type',
      'Item 3 (UAT-B HDPE v3): Cavitation',
    ]);
  });

  it('a one-item quote lists the plain words once, with no item name', () => {
    const html = render([
      { field: 'process_type', message: 'Process & machine type' },
      { field: 'machine_type', message: 'Process & machine type' },
      { field: 'plant_code', message: 'Plant / site' },
    ]);
    expect(lines(html)).toEqual(['Process &amp; machine type', 'Plant / site']);
    expect(html).toContain('Still needed before this quote can move forward:');
  });
});
