import { describe, expect, it } from 'vitest';

import { adoptServerValues, createFormDraftStore, sameFormValues } from './synced-form';

describe('adoptServerValues (the saved values changed while the card was open)', () => {
  const opened = { concept: 'Shuttle', cavitation: '8', cycle: '14.5' };

  it('an untouched form takes the server’s new values: nothing of it is unsaved', () => {
    const server = { concept: 'Shuttle with in-mold label', cavitation: '8', cycle: '12' };
    const next = adoptServerValues(opened, opened, server);
    expect(next).toEqual(server);
    expect(sameFormValues(next, server)).toBe(true);
  });

  it('a field the user typed in keeps what they typed; the others follow the server', () => {
    const typed = { ...opened, cavitation: '12' };
    const server = { concept: 'Shuttle with in-mold label', cavitation: '8', cycle: '14.5' };
    const next = adoptServerValues(typed, opened, server);
    expect(next).toEqual({
      concept: 'Shuttle with in-mold label',
      cavitation: '12',
      cycle: '14.5',
    });
    // Only the typed field differs from the server now, so a save sends only that.
    expect(
      Object.keys(next).filter(
        (k) => next[k as keyof typeof next] !== server[k as keyof typeof server],
      ),
    ).toEqual(['cavitation']);
  });

  it('when the server now holds what the user typed, the field is no longer a change', () => {
    const typed = { ...opened, cavitation: '12' };
    const server = { ...opened, cavitation: '12' };
    expect(sameFormValues(adoptServerValues(typed, opened, server), server)).toBe(true);
  });

  it('returns the same object when the server did not move', () => {
    const typed = { ...opened, cavitation: '12' };
    expect(adoptServerValues(typed, opened, opened)).toBe(typed);
  });
});

/**
 * FB-43 (N1204-19): the per-item draft store. A card's form is kept under its id (`solution:<item>`)
 * while another item is shown, and picked up again, still unsaved, when the card comes back; a field
 * nobody typed in follows anything saved meanwhile (`adoptServerValues`, as on screen).
 */
describe('the per-item draft store', () => {
  const saved = { plantCode: 'PLANT_01', machineType: '', cavitation: '' };

  it('keeps each card and item apart', () => {
    const drafts = createFormDraftStore();
    drafts.set('solution:item-1', { form: { ...saved, cavitation: '8' }, base: saved });
    drafts.set('solution:item-2', { form: { ...saved, cavitation: '16' }, base: saved });
    drafts.set('pack-out:item-1', { form: { packMethod: 'BULK' }, base: { packMethod: '' } });
    expect(drafts.get<typeof saved>('solution:item-1')!.form.cavitation).toBe('8');
    expect(drafts.get<typeof saved>('solution:item-2')!.form.cavitation).toBe('16');
    expect(drafts.has('pack-out:item-1')).toBe(true);
    expect(drafts.has('labor:item-1')).toBe(false);
    expect(drafts.keys().sort()).toEqual(['pack-out:item-1', 'solution:item-1', 'solution:item-2']);
  });

  it('gives back what was typed; a field not typed in follows a save made meanwhile', () => {
    const drafts = createFormDraftStore();
    drafts.set('solution:item-1', { form: { ...saved, cavitation: '8' }, base: saved });
    const back = drafts.get<typeof saved>('solution:item-1')!;
    const server = { ...saved, machineType: 'MT_EBM' };
    expect(adoptServerValues(back.form, back.base, server)).toEqual({
      plantCode: 'PLANT_01',
      machineType: 'MT_EBM',
      cavitation: '8',
    });
  });

  it('keeps nothing once the page that holds it is gone, and again once it is back', () => {
    const drafts = createFormDraftStore();
    drafts.open();
    drafts.set('solution:item-1', { form: saved, base: saved });
    drafts.close();
    expect(drafts.has('solution:item-1')).toBe(false);
    drafts.set('solution:item-2', { form: saved, base: saved });
    expect(drafts.keys()).toEqual(['solution:item-1']);
    drafts.open();
    expect(drafts.has('solution:item-1')).toBe(true);
  });
});
