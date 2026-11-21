import { expect, it } from 'vitest';
import { upsampleAlpha8Bilinear } from './subjectMattePreparation';

it('preserves the scalar bilinear rounding for uneven scaling and one-pixel source axes', () => {
  const cases = [[3, 4, 8, 9], [8, 9, 3, 4], [1, 4, 7, 11], [4, 1, 7, 11]] as const;
  for (const [sw, sh, dw, dh] of cases) {
    const source = Uint8Array.from({ length: sw * sh }, (_, i) => (i * 61 + 17) % 256);
    const expected = Uint8Array.from({ length: dw * dh }, (_, i) => {
      const x = Math.min(sw - 1, Math.max(0, (((i % dw) + 0.5) * sw) / dw - 0.5));
      const y = Math.min(sh - 1, Math.max(0, ((Math.floor(i / dw) + 0.5) * sh) / dh - 0.5));
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const fx = x - x0, fy = y - y0;
      const top = source[y0 * sw + x0]! * (1 - fx) + source[y0 * sw + x1]! * fx;
      const bottom = source[y1 * sw + x0]! * (1 - fx) + source[y1 * sw + x1]! * fx;
      return Math.round(top * (1 - fy) + bottom * fy);
    });
    expect(upsampleAlpha8Bilinear(source, sw, sh, dw, dh)).toEqual(expected);
  }
});
