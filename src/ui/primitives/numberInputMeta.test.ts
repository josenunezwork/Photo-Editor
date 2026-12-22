import { describe, expect, it } from 'vitest';

import { numberInputDisplayValue } from './numberInputMeta';

describe('numberInputDisplayValue', () => {
  it('formats numeric values for disabled readouts', () => {
    expect(numberInputDisplayValue(125)).toBe('125');
  });

  it('keeps string values for disabled readouts', () => {
    expect(numberInputDisplayValue('87.5')).toBe('87.5');
  });

  it('uses placeholders when the value is empty', () => {
    expect(numberInputDisplayValue('', '--')).toBe('--');
    expect(numberInputDisplayValue(undefined, '--')).toBe('--');
  });

  it('falls back to an empty string without a value or placeholder', () => {
    expect(numberInputDisplayValue(undefined)).toBe('');
  });
});
