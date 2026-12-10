import { expect, it, vi } from 'vitest';
import type { HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { applyLookChip, lookChipView, lookSnapshot, restoreLookSnapshot, steppedMargin, type LookSettingsForm } from './catalogueLookChips';

// The Looks dialog sets states the card's chips must read and keep: a removed shadow, its own colour, any margin.
const photoSize = { width: 4000, height: 3000 };
const settings: HandBuiltMethodSettings = { name: '', request: '', margin: 0.075, background: '#ffffff', shadow: 'remove', size: photoSize };

/** A form whose calls really change its settings, like the authoring hook's, remembering the shadow as the hook does. */
function liveForm(start: HandBuiltMethodSettings) {
  let current = start;
  let shadowOff: LookSettingsForm['shadowOff'];
  const form = (): LookSettingsForm => {
    if (current.shadow !== 'add') shadowOff = current.shadow;
    return { settings: current, photoSize, shadowOff, updateSettings: next => { current = next; }, usePhotoSize: vi.fn() };
  };
  return { form, get settings() { return current; } };
}

it('keeps a removed shadow through Soft Shadow on and off', () => {
  const look = liveForm(settings);
  expect(lookChipView(look.settings, photoSize).shadow).toBe(false);
  expect(applyLookChip(look.form(), { kind: 'shadow', on: true })).toBe(true);
  expect(look.settings.shadow).toBe('add');
  expect(applyLookChip(look.form(), { kind: 'shadow', on: false })).toBe(true);
  expect(look.settings.shadow).toBe('remove');
  // A kept shadow comes back as kept.
  const kept = liveForm({ ...settings, shadow: 'keep' });
  applyLookChip(kept.form(), { kind: 'shadow', on: true });
  applyLookChip(kept.form(), { kind: 'shadow', on: false });
  expect(kept.settings.shadow).toBe('keep');
});

it('shows a colour picked in the dialog as a chosen Custom chip, which White or Light grey replaces', () => {
  const view = lookChipView({ ...settings, background: '#FFEEDD' }, photoSize);
  expect([view.background, view.customBackground]).toEqual(['#ffeedd', '#ffeedd']);
  const look = liveForm({ ...settings, background: '#FFEEDD' });
  expect(applyLookChip(look.form(), { kind: 'background', value: '#ffeedd' })).toBe(false);
  expect(applyLookChip(look.form(), { kind: 'background', value: '#f2f2f2' })).toBe(true);
  expect(lookChipView(look.settings, photoSize)).toMatchObject({ background: '#f2f2f2', customBackground: null });
  // A half-typed hex in the dialog is no colour yet: nothing is chosen and no Custom chip shows.
  expect(lookChipView({ ...settings, background: '#ffe' }, photoSize)).toMatchObject({ background: null, customBackground: null });
});

it('reads the margin as the dialog\'s percentage, following each step', () => {
  expect(lookChipView(settings, photoSize).marginPercent).toBe(7.5);
  const look = liveForm(settings);
  applyLookChip(look.form(), { kind: 'room', direction: 1 });
  expect(look.settings.margin).toBe(steppedMargin(0.075, 1));
  expect(lookChipView(look.settings, photoSize).marginPercent).toBe(12.5);
  expect(lookChipView({ ...settings, margin: 0.3333 }, photoSize).marginPercent).toBe(33.3);
});

it('Undo Change puts back a removed shadow and the dialog\'s colour', () => {
  const look = liveForm({ ...settings, background: '#ffeedd' });
  const before = lookSnapshot(look.form());
  applyLookChip(look.form(), { kind: 'shadow', on: true });
  applyLookChip(look.form(), { kind: 'background', value: '#ffffff' });
  restoreLookSnapshot(look.form(), before);
  expect(look.settings).toEqual({ ...settings, background: '#ffeedd' });
  expect(lookChipView(look.settings, photoSize)).toMatchObject({ shadow: false, customBackground: '#ffeedd', marginPercent: 7.5 });
});
