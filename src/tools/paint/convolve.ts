import type { StrokeCoverageReader } from '@/engine/gl/rawTextureTileSnapshot';
import type { StrokeDirtyRect } from '@/tools/paint/brush';

export type ConvolveMode = 'blur' | 'sharpen';

function isCoverageReader(value: ArrayLike<number> | StrokeCoverageReader): value is StrokeCoverageReader {
  return typeof (value as StrokeCoverageReader).coverageAt === 'function';
}

export function convolveCenterWeight(mode: ConvolveMode, rate: number): number {
  const percent = Math.min(Math.max(rate, 0) / 100, 1);
  return mode === 'blur'
    ? 64 + percent * (0.25 - 64)
    : -512 + percent * (-64 - -512);
}

/**
 * Recompute a Convolve brush result from pristine stroke-start pixels.
 * RGB is convolved in 8-bit sRGB; alpha is copied unchanged.
 */
export function convolveStroke(
  source: ArrayLike<number>,
  width: number,
  height: number,
  coverage: ArrayLike<number> | StrokeCoverageReader,
  rect: StrokeDirtyRect | null,
  mode: ConvolveMode,
  rate: number,
): Uint8Array {
  const output = new Uint8Array(width * height * 4);
  for (let index = 0; index < output.length; index += 1) {
    output[index] = source[index] ?? 0;
  }

  if (!rect || width <= 0 || height <= 0) return output;

  const reader = isCoverageReader(coverage) ? coverage : null;
  const flatCoverage = isCoverageReader(coverage) ? null : coverage;
  const center = convolveCenterWeight(mode, rate);
  const divisor = center + 8;
  const x1 = Math.min(width, rect.x + rect.w);
  const y1 = Math.min(height, rect.y + rect.h);

  for (let y = Math.max(0, rect.y); y < y1; y += 1) {
    for (let x = Math.max(0, rect.x); x < x1; x += 1) {
      const pixel = y * width + x;
      const rawCoverage = reader ? reader.coverageAt(x, y) : (flatCoverage![pixel] ?? 0);
      const amount = Math.min(1, Math.max(0, rawCoverage));
      if (amount <= 0) continue;

      const target = pixel * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        let sum = (source[target + channel] ?? 0) * center;
        for (let oy = -1; oy <= 1; oy += 1) {
          const sy = Math.min(height - 1, Math.max(0, y + oy));
          for (let ox = -1; ox <= 1; ox += 1) {
            if (ox === 0 && oy === 0) continue;
            const sx = Math.min(width - 1, Math.max(0, x + ox));
            sum += source[(sy * width + sx) * 4 + channel] ?? 0;
          }
        }
        const filtered = Math.min(255, Math.max(0, sum / divisor));
        const original = source[target + channel] ?? 0;
        output[target + channel] = Math.round(original + (filtered - original) * amount);
      }
      output[target + 3] = source[target + 3] ?? 0;
    }
  }

  return output;
}
