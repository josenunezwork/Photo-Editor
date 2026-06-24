import { describe, expect, it } from 'vitest';

import { selectDisabledTriggerLabel, selectDisplayLabel } from './selectMeta';

describe('selectDisplayLabel', () => {
  it('returns the label for flat select options', () => {
    expect(selectDisplayLabel('multiply', [
      { label: 'Normal', value: 'normal' },
      { label: 'Multiply', value: 'multiply' },
    ])).toBe('Multiply');
  });

  it('returns the label for grouped select options', () => {
    expect(selectDisplayLabel('screen', [], [
      {
        label: 'Default',
        options: [
          { label: 'Normal', value: 'normal' },
          { label: 'Screen', value: 'screen' },
        ],
      },
    ])).toBe('Screen');
  });

  it('falls back to the raw value when the option is unknown', () => {
    expect(selectDisplayLabel('custom-mode')).toBe('custom-mode');
  });
});

describe('selectDisabledTriggerLabel', () => {
  it('combines the control label and displayed value', () => {
    expect(selectDisabledTriggerLabel('Layer blend mode', 'Normal')).toBe('Layer blend mode: Normal');
  });

  it('falls back when the control label is blank', () => {
    expect(selectDisabledTriggerLabel('   ', 'Normal')).toBe('Select value: Normal');
  });

  it('omits an empty displayed value', () => {
    expect(selectDisabledTriggerLabel('Layer blend mode', '   ')).toBe('Layer blend mode');
  });
});
