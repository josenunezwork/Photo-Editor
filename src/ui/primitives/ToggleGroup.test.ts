import { describe, expect, it } from 'vitest';

import { toggleGroupItemAriaLabel } from './ToggleGroup';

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
