import { describe, expect, it } from 'vitest';

import {
  checkedClipboardImageTargetDimensions,
  clipboardImageSuccessMessage,
  normalizeClipboardImageScale,
} from './clipboardImage';

describe('clipboard image scaling', () => {
  it('defaults invalid or omitted requests to native size', () => {
    expect(normalizeClipboardImageScale(undefined)).toBe(1);
    expect(normalizeClipboardImageScale(0)).toBe(1);
    expect(normalizeClipboardImageScale(Number.NaN)).toBe(1);
    expect(checkedClipboardImageTargetDimensions(7, 5)).toEqual({ height: 5, scale: 1, width: 7 });
  });

  it('rounds and validates the exact scaled clipboard target', () => {
    expect(checkedClipboardImageTargetDimensions(10_001, 4_001, 0.5)).toEqual({
      height: 2_001,
      scale: 0.5,
      width: 5_001,
    });
    expect(checkedClipboardImageTargetDimensions(3, 1, 0.25)).toEqual({ height: 1, scale: 0.25, width: 1 });
    expect(() => checkedClipboardImageTargetDimensions(16_384, 16_384, 1)).toThrow(/Maximum supported/);
  });

  it('states a non-native scale in complete standalone toast copy', () => {
    expect(clipboardImageSuccessMessage('copy-image', 1)).toBe('Copied image to clipboard.');
    expect(clipboardImageSuccessMessage('copy-image', 0.5)).toBe('Copied image to clipboard at 50%.');
    expect(clipboardImageSuccessMessage('cut-pixels', 0.25)).toBe('Cut pixels to clipboard at 25%.');
    expect(clipboardImageSuccessMessage('copy-selection', 1)).toBe('Copied selected pixels to clipboard.');
  });
});
