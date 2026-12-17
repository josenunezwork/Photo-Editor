import { describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ exact: 0 }));
vi.mock('@/lib/color/color', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/color/color')>();
  return { ...actual, linearToSrgb: (v: number) => { calls.exact++; return actual.linearToSrgb(v); } };
});

import type { GeneralImageFrameTransform } from './framing';
import { renderGeneralImageFrame } from './framingRaster';

describe('framing raster encode path', () => {
  it('encodes through the bracket table, not one exact pow per channel', () => {
    const width = 64, height = 64;
    const data = new Uint8Array(width * height * 4);
    for (let p = 0; p < width * height; p++) { data[p * 4] = (p * 7) & 255; data[p * 4 + 1] = (p * 13) & 255; data[p * 4 + 2] = (p * 29) & 255; data[p * 4 + 3] = 255; }
    const source = { width, height, data };
    const transform: GeneralImageFrameTransform = { source, output: source, centerX: 32.4, centerY: 31.8, scale: 1, rotation: 4 };
    renderGeneralImageFrame(source, source, transform, null);
    calls.exact = 0;
    renderGeneralImageFrame(source, source, transform, null);
    // 12,288 channel encodes; the table table answers all but boundary buckets (the first call builds the table).
    expect(calls.exact).toBeLessThan(width * height * 3 * 0.1);
  });
});
