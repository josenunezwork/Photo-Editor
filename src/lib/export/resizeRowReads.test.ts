import { describe, expect, it } from 'vitest';

import { resizeExportPixels } from './resize';

/** Source byte reads, counted through a proxy: the old resampler read every byte about six times per shrink. */
function countedSource(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i++) data[i] = (i * 31) & 255;
  const counts = { reads: 0 };
  const proxy = new Proxy(data, {
    get(target, key, receiver) {
      if (typeof key === 'string' && key.length > 0 && key.charCodeAt(0) >= 48 && key.charCodeAt(0) <= 57) counts.reads++;
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  void 0;
  return { source: { width, height, data: proxy as Uint8Array }, plain: { width, height, data }, counts };
}

describe('resizeExportPixels reads each source row once per shrink', () => {
  it('linearises every source byte once when shrinking 4x', () => {
    const { source, plain, counts } = countedSource(64, 64);
    const result = resizeExportPixels(source, 16, 16);
    // Before: each source row was converted for every output row whose kernel touched it (about six).
    expect(counts.reads).toBe(64 * 64 * 4);
    expect(Buffer.from(result.data).equals(Buffer.from(resizeExportPixels(plain, 16, 16).data))).toBe(true);
  });
});
