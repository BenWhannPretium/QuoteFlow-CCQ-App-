import type { FlaggedAnswerView } from '@ccq/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { FlaggedAnswers } from './FlaggedAnswers';

/** FB-58 (N1210-21): the banner for answers that raise a flag. Never colour alone; never a button. */
const delivered: FlaggedAnswerView = {
  id: 'delivered_pricing',
  field: 'price_basis',
  fieldLabel: 'Delivered or FOB',
  answer: 'DELIVERED',
  answerLabel: 'Delivered',
  itemNo: null,
  label: 'Delivered pricing requested: check the freight before quoting',
  help: 'The customer wants a delivered price, so the freight must be in the price.',
  severity: 'warning',
  showOn: ['quoting', 'final_review', 'offer_letter'],
};

describe('FlaggedAnswers', () => {
  it('shows the label, the field and its answer, with an icon and a warning tone', () => {
    const html = renderToStaticMarkup(<FlaggedAnswers flags={[delivered]} place="quoting" />);
    expect(html).toContain('Delivered pricing requested: check the freight before quoting');
    expect(html).toContain('Delivered or FOB: <span class="font-medium">Delivered</span>');
    expect(html).toContain('data-tone="warning"');
    expect(html).toContain('<svg');
    expect(html).toContain('Warning: ');
    expect(html).not.toContain('<button');
  });

  it('renders nothing for a place the flag is not shown on, or with no flags (switched off)', () => {
    expect(renderToStaticMarkup(<FlaggedAnswers flags={[delivered]} place="engineering" />)).toBe(
      '',
    );
    expect(renderToStaticMarkup(<FlaggedAnswers flags={[]} place="quoting" />)).toBe('');
    expect(renderToStaticMarkup(<FlaggedAnswers flags={undefined} place="quoting" />)).toBe('');
  });

  it('names the item for an item answer, and a notice has no warning tone', () => {
    const html = renderToStaticMarkup(
      <FlaggedAnswers
        flags={[
          {
            ...delivered,
            id: 'bags',
            field: 'packaging_type',
            fieldLabel: 'Pack-out',
            answer: 'BAGGED',
            answerLabel: 'Bagged',
            itemNo: 2,
            severity: 'notice',
            help: '',
            showOn: ['engineering'],
          },
        ]}
        place="engineering"
      />,
    );
    expect(html).toContain('Item 2: ');
    expect(html).not.toContain('data-tone');
    expect(html).toContain('Note: ');
  });
});
