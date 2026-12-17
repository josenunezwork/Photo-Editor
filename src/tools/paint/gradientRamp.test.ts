import { describe, expect, it } from 'vitest';

import { createGradientPixels, type GradientOptions } from './gradient';
import { gradientFillDither, gradientFillPaintAt, gradientFillSpec } from './gradientRamp';

const line = { start: { x: 9.3, y: 6.7 }, end: { x: 51.2, y: 33.4 } };
const stops = [
  { id: 'a', offset: 0.1, color: '#101820', opacity: 1 },
  { id: 'b', offset: 0.45, color: '#f2aa4c', opacity: 0.4 },
  { id: 'c', offset: 0.8, color: '#2c5f2d', opacity: 1 },
];
const options = (partial: Partial<GradientOptions>): GradientOptions => ({
  shape: 'linear', colorMode: 'fg-bg', blendSpace: 'perceptual', reverse: false, dither: false, ...partial,
});

describe('gradient shader mirror', () => {
  it.each([
    ['linear', {}], ['reflected', { shape: 'reflected' }], ['radial', { shape: 'radial' }], ['conical', { shape: 'conical' }],
    ['linear blend', { blendSpace: 'linear' }], ['reversed', { reverse: true }], ['to transparent', { colorMode: 'fg-transparent' }],
    ['custom stops', { colorMode: 'custom', stops }], ['custom stops, linear blend, radial', { colorMode: 'custom', stops, blendSpace: 'linear', shape: 'radial' }],
  ] as const)('is the 8-bit CPU fill before quantization: %s', (_label, partial) => {
    const width = 64;
    const height = 40;
    const cpu = createGradientPixels(width, height, { x: 0, y: 0 }, line, '#0b1d3a', '#f4e9d8', options(partial), null);
    const spec = gradientFillSpec(line, '#0b1d3a', '#f4e9d8', options(partial))!;
    const paint = [0, 0, 0, 0];
    let worst = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        gradientFillPaintAt(spec, x, y, paint);
        for (let channel = 0; channel < 4; channel += 1) {
          worst = Math.max(worst, Math.abs(paint[channel]! * 255 - cpu[(y * width + x) * 4 + channel]!));
        }
      }
    }
    // Half a byte is the rounding the 8-bit fill applies; the rest is float order of operations.
    expect(worst).toBeLessThanOrEqual(0.5 + 1e-6);
  });

  it('refuses a ramp longer than one draw carries and pads a short one', () => {
    const many = Array.from({ length: 17 }, (_, index) => ({ id: index.toString(), offset: index / 16, color: '#336699', opacity: 1 }));
    expect(gradientFillSpec(line, '#000000', '#ffffff', options({ colorMode: 'custom', stops: many }))).toBeNull();
    const spec = gradientFillSpec(line, '#000000', '#ffffff', options({ colorMode: 'custom', stops: many.slice(0, 16) }))!;
    expect([spec.stopCount, spec.stopColors.length, spec.stopOffsets.length]).toEqual([16, 64, 16]);
  });

  it('dithers by a fixed integer hash within half an 8-bit step of the encoded value', () => {
    let low = 1;
    let high = -1;
    let sum = 0;
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        const value = gradientFillDither(x, y);
        low = Math.min(low, value);
        high = Math.max(high, value);
        sum += value;
      }
    }
    expect(low).toBeGreaterThanOrEqual(-0.5);
    expect(high).toBeLessThan(0.5);
    expect(high - low).toBeGreaterThan(0.95);
    expect(Math.abs(sum / 4096)).toBeLessThan(0.02);
    const plain = [0, 0, 0, 0];
    const dithered = [0, 0, 0, 0];
    gradientFillPaintAt(gradientFillSpec(line, '#0b1d3a', '#f4e9d8', options({}))!, 30, 20, plain);
    gradientFillPaintAt(gradientFillSpec(line, '#0b1d3a', '#f4e9d8', options({ dither: true }))!, 30, 20, dithered);
    expect(dithered).not.toEqual(plain);
    expect(dithered[3]).toBe(plain[3]);
  });
});
