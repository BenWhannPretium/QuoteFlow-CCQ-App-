import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { FieldDefinitionsContext } from '@/help/context';
import { Field as IntakeField, HelpText } from '@/intake/ui';

import { FieldHelpButton, GlossaryLink } from './FieldHelp';
import { Field } from './forms';

/**
 * FB-63 (N1210-26): "Show field definitions". On (the default) is today's screens; off moves the help
 * behind an "i" named "About <label>"; a field with no help shows no "i"; errors and required marks never
 * hide. Keyboard open and close (Radix popover: Enter/Space opens, Escape closes, focus returns) is in
 * the Playwright happy path (`e2e/fb63.spec.ts`).
 */
const html = (el: ReactElement, show?: boolean) =>
  renderToStaticMarkup(
    show === undefined ? (
      el
    ) : (
      <FieldDefinitionsContext.Provider value={show}>{el}</FieldDefinitionsContext.Provider>
    ),
  );

// useId differs between renders; compare structure without the generated ids.
const noIds = (s: string) => s.replace(/«[^»]*»|:r[0-9a-z]+:/g, 'ID');

const formsField = (props: Partial<Parameters<typeof Field>[0]> = {}) => (
  <Field label="MOQ" hint="The smallest order the customer commits to" {...props}>
    {(id) => <input id={id} />}
  </Field>
);

describe('forms Field', () => {
  it('on (the default, also with no provider) shows the hint exactly as before, and no "i"', () => {
    const outside = html(formsField());
    expect(noIds(html(formsField(), true))).toBe(noIds(outside));
    expect(outside).toContain('The smallest order the customer commits to');
    expect(outside).not.toContain('field-help-button');
    expect(outside).toContain('aria-describedby');
  });

  it('off hides the hint, shows an "i" named for the field, and never hides the error', () => {
    const off = html(formsField({ error: 'Enter the MOQ', required: true }), false);
    expect(off).not.toContain('The smallest order the customer commits to');
    expect(off).toContain('<span class="sr-only">About MOQ</span>');
    // Not an aria-label: that would make the field's label find the button too (getByLabel, assistive tech).
    expect(off).not.toContain('aria-label="About');
    expect(off).toContain('data-testid="field-help-button"');
    expect(off).toContain('Enter the MOQ');
    expect(off).toContain('role="alert"');
  });

  it('no hint: no "i" either way', () => {
    const bare = <Field label="Notes">{(id) => <input id={id} />}</Field>;
    expect(html(bare, false)).not.toContain('field-help-button');
    expect(html(bare, true)).not.toContain('field-help-button');
  });

  it('a term keeps its "i" (with the glossary link) while definitions show', () => {
    const on = html(formsField({ term: 'moq' }), true);
    expect(on).toContain('The smallest order the customer commits to');
    expect(on).toContain('<span class="sr-only">About MOQ</span>');
  });
});

describe('intake Field and HelpText', () => {
  const intake = (props: Partial<Parameters<typeof IntakeField>[0]> = {}) => (
    <IntakeField id="f-additive" label="Additive" help="Anything added to the resin" {...props}>
      <select id="f-additive" />
    </IntakeField>
  );

  it('on is today: the help line with its id; off: an "i" in its place', () => {
    expect(html(intake(), true)).toBe(html(intake()));
    expect(html(intake())).toContain('id="f-additive-help"');
    const off = html(intake({ required: true }), false);
    expect(off).not.toContain('Anything added to the resin');
    expect(off).toContain('<span class="sr-only">About Additive</span>');
    expect(off).toContain('data-required="true"');
  });

  it('no help, no "i"; a term adds the "i" while on', () => {
    expect(html(intake({ help: undefined }), false)).not.toContain('field-help-button');
    expect(html(intake({ term: 'additive' }), true)).toContain(
      '<span class="sr-only">About Additive</span>',
    );
  });

  it('HelpText: the line when on (with the glossary link for a term), an "i" when off', () => {
    const line = (
      <HelpText id="x-help" label="Colour is added" text="Tick it" term="let_down_ratio" />
    );
    const on = html(line, true);
    expect(on).toContain('Tick it');
    expect(on).toContain('href="/help/glossary#let_down_ratio"');
    const off = html(line, false);
    expect(off).not.toContain('Tick it');
    expect(off).toContain('<span class="sr-only">About Colour is added</span>');
    expect(html(<HelpText label="x" text={undefined} />, false)).toBe('');
  });
});

describe('the "i" and the glossary link', () => {
  it('is a 24 px button with an accessible name; nothing without text or term', () => {
    const button = html(<FieldHelpButton label="PCR" text="Recycled content" />);
    expect(button).toContain('type="button"');
    expect(button).toContain('<span class="sr-only">About PCR</span>');
    expect(button).toContain('size-6');
    expect(html(<FieldHelpButton label="PCR" text={undefined} />)).toBe('');
  });

  it('links to the term on the glossary page, in a new tab, saying so', () => {
    const link = html(<GlossaryLink term="pcr" />);
    expect(link).toContain('href="/help/glossary#pcr"');
    expect(link).toContain('target="_blank"');
    expect(link).toContain('More in the glossary');
    expect(link).toContain('(opens in a new tab)');
  });
});
