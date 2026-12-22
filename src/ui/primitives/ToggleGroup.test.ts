
import { describe, expect, it } from 'vitest';

import { toggleGroupItemAriaLabel } from './ToggleGroup';

describe('toggleGroupItemAriaLabel', () => {

  it('announces why a disabled item is unavailable', () => {
    expect(toggleGroupItemAriaLabel({
      disabled: true,
      disabledReason: 'Select an unlocked raster layer.',
      label: 'Current layer',
      value: 'layer',
    })).toBe('Current layer. Unavailable: Select an unlocked raster layer.');
  });
});
