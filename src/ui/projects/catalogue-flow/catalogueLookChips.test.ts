import { expect, it, vi } from 'vitest';
import { HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, HAND_BUILT_SIZES,
  type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { applyLookChip, lookChipView, otherSizeCount, lookSnapshot, restoreLookSnapshot, steppedMargin, type LookSettingsForm } from './catalogueLookChips';

const photoSize = { width: 4000, height: 3000 };
const settings: HandBuiltMethodSettings = { name: '', request: '', margin: 0.2, background: '#ffffff', shadow: 'keep', size: photoSize };
const form = (current: HandBuiltMethodSettings = settings, size = photoSize): LookSettingsForm & {
  updateSettings: ReturnType<typeof vi.fn>; usePhotoSize: ReturnType<typeof vi.fn>;
} => ({ settings: current, photoSize: size, updateSettings: vi.fn(), usePhotoSize: vi.fn() });

it('reads the chosen chips from the real settings and offers the photos\' size once', () => {
  expect(lookChipView(settings, photoSize)).toEqual({ background: '#ffffff', size: 'photos',
    sizes: ['photos', 'square-2000', 'square-1600', 'portrait-1600-2000'], shadow: false, moreRoom: true, lessRoom: true,
    customBackground: null, marginPercent: 20 });
  // Photos already 2000 square: "Original size" is that size, so Square 2000 is not offered twice.
  const square = lookChipView({ ...settings, size: HAND_BUILT_SIZES['square-2000'] }, HAND_BUILT_SIZES['square-2000']);
  expect(square.sizes).toEqual(['photos', 'square-1600', 'portrait-1600-2000']);
  expect(square.size).toBe('photos');
  const grey = lookChipView({ ...settings, background: '#F2F2F2', shadow: 'add', size: HAND_BUILT_SIZES['portrait-1600-2000'] }, photoSize);
  expect([grey.background, grey.shadow, grey.size]).toEqual(['#f2f2f2', true, 'portrait-1600-2000']);
  // A colour picked in the dialog is its own chosen Custom chip; a custom size selects no size chip.
  const custom = lookChipView({ ...settings, background: '#ffeedd', size: { width: 900, height: 700 } }, photoSize);
  expect([custom.background, custom.customBackground, custom.size]).toEqual(['#ffeedd', '#ffeedd', null]);
});

it('steps the margin by five points and stops at the ends of its range', () => {
  expect(steppedMargin(0.075, 1)).toBe(0.125);
  expect(steppedMargin(0.075, -1)).toBe(HAND_BUILT_MIN_MARGIN);
  expect(steppedMargin(HAND_BUILT_MIN_MARGIN, -1)).toBeNull();
  expect(steppedMargin(0.43, 1)).toBe(HAND_BUILT_MAX_MARGIN);
  expect(steppedMargin(HAND_BUILT_MAX_MARGIN, 1)).toBeNull();
  const atEnd = lookChipView({ ...settings, margin: HAND_BUILT_MAX_MARGIN }, photoSize);
  expect([atEnd.moreRoom, atEnd.lessRoom]).toEqual([false, true]);
});

it('makes every change through the dialog form\'s own calls, and nothing for a chip already chosen', () => {
  const f = form();
  expect(applyLookChip(f, { kind: 'background', value: '#f2f2f2' })).toBe(true);
  expect(f.updateSettings).toHaveBeenLastCalledWith({ ...settings, background: '#f2f2f2' });
  expect(applyLookChip(f, { kind: 'room', direction: 1 })).toBe(true);
  expect(f.updateSettings).toHaveBeenLastCalledWith({ ...settings, margin: 0.25 });
  expect(applyLookChip(f, { kind: 'shadow', on: true })).toBe(true);
  expect(f.updateSettings).toHaveBeenLastCalledWith({ ...settings, shadow: 'add' });
  expect(applyLookChip(f, { kind: 'size', value: 'square-2000' })).toBe(true);
  expect(f.updateSettings).toHaveBeenLastCalledWith({ ...settings, size: HAND_BUILT_SIZES['square-2000'] });
  // "Original size" is the form's own "photos" choice.
  const sized = form({ ...settings, size: HAND_BUILT_SIZES['square-1600'] });
  expect(applyLookChip(sized, { kind: 'size', value: 'photos' })).toBe(true);
  expect(sized.usePhotoSize).toHaveBeenCalledTimes(1);
  expect(sized.updateSettings).not.toHaveBeenCalled();
  const calls = f.updateSettings.mock.calls.length;
  expect(applyLookChip(f, { kind: 'background', value: '#FFFFFF' })).toBe(false);
  expect(applyLookChip(f, { kind: 'shadow', on: false })).toBe(false);
  expect(applyLookChip(f, { kind: 'size', value: 'photos' })).toBe(false);
  expect(applyLookChip(form({ ...settings, margin: HAND_BUILT_MIN_MARGIN }), { kind: 'room', direction: -1 })).toBe(false);
  expect(f.updateSettings).toHaveBeenCalledTimes(calls);
  // A look that had a soft shadow all along: off keeps the photo's own shadow.
  const shadowed = form({ ...settings, shadow: 'add' });
  applyLookChip(shadowed, { kind: 'shadow', on: false });
  expect(shadowed.updateSettings).toHaveBeenCalledWith({ ...settings, shadow: 'keep' });
});

it('puts a snapshot back through the same calls, following the photos\' size again when it did before', () => {
  const before = lookSnapshot(form());
  expect(before.photoSize).toBe(true);
  const after = form({ ...settings, size: HAND_BUILT_SIZES['square-2000'], background: '#f2f2f2' });
  restoreLookSnapshot(after, before);
  expect(after.updateSettings).toHaveBeenCalledWith(settings);
  expect(after.usePhotoSize).toHaveBeenCalledTimes(1);
  const fixed = lookSnapshot(form({ ...settings, size: HAND_BUILT_SIZES['square-1600'] }));
  const later = form({ ...settings, size: HAND_BUILT_SIZES['square-2000'] });
  restoreLookSnapshot(later, fixed);
  expect(later.usePhotoSize).not.toHaveBeenCalled();
});

it('mentions photos of another size only when the look keeps the photos\' own size', () => {
  const view = (size: HandBuiltMethodSettings['size']) => lookChipView({ ...settings, size }, photoSize);
  expect(otherSizeCount(view(photoSize), 4)).toBe(4);
  // A preset or a custom size fits every photo to it, so nothing is left at its own size.
  expect(otherSizeCount(view(HAND_BUILT_SIZES['square-2000']), 4)).toBe(0);
  expect(otherSizeCount(view({ width: 900, height: 700 }), 4)).toBe(0);
  expect(otherSizeCount(view(photoSize), 0)).toBe(0);
});
