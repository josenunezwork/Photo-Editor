import { describe, expect, it } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { prepareSinglePaneImageMask } from './glassPaneImageEdit';

function makeMask(rects: readonly (readonly [number, number, number, number])[]) {
  const width = 64, height = 64;
  const rgba = new Uint8Array(width * height * 4);
  for (const [x0, y0, w, h] of rects) for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) rgba[(y * width + x) * 4 + 3] = 210;
  }
  return encodeGeneralImagePixels(width, height, rgba)!;
}

describe('single-cubby image-edit footprint', () => {
  it('rejects multiple panes, a bank-sized mask, and a missing mask', () => {
    expect(prepareSinglePaneImageMask(makeMask([[4, 8, 12, 18], [24, 8, 12, 18]]))).toBeNull();
    expect(prepareSinglePaneImageMask(makeMask([[4, 8, 45, 45]]))).toBeNull();
    expect(prepareSinglePaneImageMask(null)).toBeNull();
  });

  it('erodes one window inward while preserving partial mask coverage and all exclusions', () => {
    const admitted = prepareSinglePaneImageMask(makeMask([[4, 8, 12, 18]]));
    expect(admitted).not.toBeNull();
    expect(decodeGeneralImagePixels(admitted!)).toEqual(decodeGeneralImagePixels(makeMask([[5, 9, 10, 16]])));
  });
});
