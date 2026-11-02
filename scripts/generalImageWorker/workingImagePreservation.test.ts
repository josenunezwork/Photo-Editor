import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { verifyWorkingImagePreservation } from './workingImagePreservation';

const pixels = (values: number[]) => encodeGeneralImagePixels(values.length / 4, 1, Uint8Array.from(values))!;

describe('working image dual preservation', () => {
  const original = pixels([10, 20, 30, 255, 40, 50, 60, 1, 70, 80, 90, 0]);
  const permission = pixels([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0]);
  const secondEdit = pixels([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0]);
  const incumbent = pixels([100, 20, 30, 255, 40, 50, 60, 1, 70, 80, 90, 0]);
  const result = pixels([100, 20, 30, 255, 140, 50, 60, 1, 70, 80, 90, 0]);

  it('retains the earlier accepted edit outside the later edit without restoring ORIGINAL', () => {
    expect(verifyWorkingImagePreservation(original, incumbent, result, permission, secondEdit)).toBe(true);
    expect(verifyWorkingImagePreservation(original, incumbent, original, permission, secondEdit)).toBe(false);
  });

  it('checks ORIGINAL permission independently of the later effective support', () => {
    const unbounded = pixels([100, 20, 30, 255, 140, 50, 60, 1, 71, 80, 90, 0]);
    expect(verifyWorkingImagePreservation(original, incumbent, unbounded, permission, null)).toBe(false);
    expect(verifyWorkingImagePreservation(original, unbounded, result, permission, secondEdit)).toBe(false);
  });

  it('preserves protected hidden RGB and exact low alpha without a canvas round trip', () => {
    const changedAlpha = pixels([100, 20, 30, 255, 140, 50, 60, 2, 70, 80, 90, 0]);
    expect(verifyWorkingImagePreservation(original, incumbent, changedAlpha, permission, secondEdit)).toBe(false);
    expect(verifyWorkingImagePreservation(original, changedAlpha, result, permission, secondEdit)).toBe(false);
  });

  it('refuses malformed pixels and every substituted geometry', () => {
    expect(verifyWorkingImagePreservation(original, { ...incumbent, rgbaBase64: '?' }, result, permission, secondEdit)).toBe(false);
    for (const position of ['current', 'candidate', 'permission', 'effective'] as const) {
      const wrong = pixels([1, 2, 3, 255]);
      expect(verifyWorkingImagePreservation(original, position === 'current' ? wrong : incumbent, position === 'candidate' ? wrong : result, position === 'permission' ? wrong : permission, position === 'effective' ? wrong : secondEdit)).toBe(false);
    }
  });
});
