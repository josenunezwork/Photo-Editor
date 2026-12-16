import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { TOGGLE_GROUP_COARSE_FLOOR_CLASS, toggleGroupItemAriaLabel } from './ToggleGroup';

describe('toggleGroupItemAriaLabel', () => {
  it('keeps enabled item labels concise', () => {
    expect(toggleGroupItemAriaLabel({ label: 'Merged', value: 'merged' })).toBe('Merged');
    expect(toggleGroupItemAriaLabel({ ariaLabel: 'Sample merged image', label: 'Merged', value: 'merged' })).toBe(
      'Sample merged image',
    );
  });

  it('announces why a disabled item is unavailable', () => {
    expect(toggleGroupItemAriaLabel({
      disabled: true,
      disabledReason: 'Select an unlocked raster layer.',
      label: 'Current layer',
      value: 'layer',
    })).toBe('Current layer. Unavailable: Select an unlocked raster layer.');
  });

  it('uses the focus tooltip as the reason when no dedicated reason is supplied', () => {
    expect(toggleGroupItemAriaLabel({
      disabled: true,
      label: 'Intersect',
      tooltip: 'Create a selection before intersecting.',
      value: 'intersect',
    })).toBe('Intersect. Unavailable: Create a selection before intersecting.');
  });
});

// UX9 G9. Two things have to stay true at once: a coarse pointer gets a 44 px
// target where the surface has room for one, and the tool options bar — the
// largest group of call sites, inside a 40 px bar — keeps the density it has.
// The tier stays opt-in so the track fits inside the tool options bar.
describe('coarse-pointer tier', () => {
  const source = readFileSync(new URL('./ToggleGroup.tsx', import.meta.url), 'utf8');

  it('spells the 44 px floor as a literal Tailwind can scan', () => {
    expect(TOGGLE_GROUP_COARSE_FLOOR_CLASS).toBe(
      '[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11',
    );
    expect(source).toContain("'" + TOGGLE_GROUP_COARSE_FLOOR_CLASS + "'");
  });

  it('keeps the item inside the 28 px track', () => {
    // 24px segments inside the track's 2px inset: the same 28px the bordered track had.
    expect(source).toContain('control-segmented relative inline-grid auto-cols-fr grid-flow-col gap-0.5 rounded bg-control-fill p-0.5');
    expect(source).toContain(
      "'focus-ring control-segment relative inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-[6px] px-2 text-[12px] text-secondary transition-[color,background-color] duration-150 ease-pro motion-reduce:transition-none hover:text-primary data-[state=off]:hover:bg-control-fill-hover data-[state=on]:text-primary',",
    );
    // The floor may only ever reach an item through the opt-in prop.
    expect(source).toContain("coarse === 'floor' && TOGGLE_GROUP_COARSE_FLOOR_CLASS,");
  });
});
