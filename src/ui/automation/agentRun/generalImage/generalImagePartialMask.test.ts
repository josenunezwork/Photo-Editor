import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { generalImagePartialMask } from './generalImagePartialMask';
const pixels = (bytes: number[]) => encodeGeneralImagePixels(bytes.length / 4, 1, new Uint8Array(bytes))!;

describe('partial preview support', () => {
  it('shimmers only over changed pixels, including an alpha-only change', () => {
    const source = pixels([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255]);
    const partial = pixels([1, 2, 3, 255, 4, 5, 9, 255, 7, 8, 9, 0]);
    expect([...decodeGeneralImagePixels(generalImagePartialMask(source, partial, null)!)!]).toEqual([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255]);
  });
  it('excludes changed pixels outside the area permission, including disconnected protected islands', () => {
    const source = pixels([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255]);
    const partial = pixels([9, 2, 3, 255, 9, 5, 6, 255, 9, 8, 9, 255]);
    const permission = pixels([0, 0, 0, 0, 0, 0, 0, 128, 0, 0, 0, 0]);
    expect([...decodeGeneralImagePixels(generalImagePartialMask(source, partial, permission)!)!]).toEqual([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0]);
  });
  it('shows no change support for identical pixels and refuses mismatched coordinates', () => {
    const source = pixels([1, 2, 3, 255]);
    expect(decodeGeneralImagePixels(generalImagePartialMask(source, source, null)!)![3]).toBe(0);
    expect(generalImagePartialMask(source, pixels([1, 2, 3, 255, 1, 2, 3, 255]), null)).toBeNull();
    expect(generalImagePartialMask(null, source, null)).toBeNull();
  });
});
