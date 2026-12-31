import { describe, expect, it } from 'vitest';

import { sized } from '@/lib/automation/askChain/picture';

import { coverAt } from './coverAt';

/** What it was before: the mask as an opaque gray picture through `sized`. */
function before({ alpha, height, width }: Parameters<typeof coverAt>[0], size: Parameters<typeof coverAt>[1]): Uint8Array {
  const gray = new Uint8ClampedArray(width * height * 4);
  alpha.forEach((value, p) => { gray.fill(value, p * 4, p * 4 + 3); gray[p * 4 + 3] = 255; });
  const { data } = sized({ width, height, data: gray }, size);
  return Uint8Array.from({ length: size.width * size.height }, (_, p) => data[p * 4]!);
}
/** A disc with a soft rim, a flat half, and noise: rims, plain places and every pair of values. */
function mask(width: number, height: number): Uint8Array {
  let seed = 7;
  return Uint8Array.from({ length: width * height }, (_, p) => {
    const x = p % width, y = (p - x) / width;
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    if (y > height * 0.75) return seed >>> 24;
    return Math.max(0, Math.min(255, Math.round((height * 0.3 - Math.hypot(x - width / 2, y - height * 0.4)) * 40 + 128)));
  });
}

describe('coverAt', () => {
  it.each([[64, 64, 311, 207], [64, 64, 128, 128], [64, 64, 64, 64], [64, 64, 50, 90], [64, 48, 40, 21], [64, 64, 1, 300], [96, 96, 1231, 877]])('%i × %i as large as %i × %i is the same as before, byte for byte', (width, height, wide, high) => {
    const small = { width, height, alpha: mask(width, height) };
    expect(Buffer.compare(coverAt(small, { width: wide, height: high }), before(small, { width: wide, height: high }))).toBe(0);
  });
});
