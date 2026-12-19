import { describe, expect, it } from 'vitest';
import { fuzzySelect, selectByColor } from './fuzzy';

/**
 * Opaque photos must select exactly what they selected before transparency
 * handling arrived. The checksum was taken from the pre-transparency
 * implementation over 12 seeded opaque images, every criterion, four
 * thresholds, antialias on and off, diagonal on and off, flood and by-colour.
 */
function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

describe('opaque selections are unchanged by transparency handling', () => {
  it('matches the pre-transparency checksum for random opaque images', () => {
    const r = rng(7);
    const criteria = ['composite', 'red', 'green', 'blue', 'hue', 'saturation', 'value', 'alpha'] as const;
    let hash = 7;
    for (let t = 0; t < 12; t += 1) {
      const w = 40;
      const h = 30;
      const data = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i += 1) {
        const base = r() * 255;
        for (let c = 0; c < 3; c += 1) data[i * 4 + c] = Math.max(0, Math.min(255, base + (r() - 0.5) * 60));
        data[i * 4 + 3] = 255;
      }
      const buf = { width: w, height: h, data };
      for (const criterion of criteria) {
        for (const threshold of [0, 15, 60, 255]) {
          for (const antialias of [true, false]) {
            for (const diagonal of [true, false]) {
              const options = { threshold, criterion, antialias, diagonal };
              const px = Math.floor(r() * w);
              const py = Math.floor(r() * h);
              const flood = fuzzySelect(buf, px, py, options);
              const byColor = selectByColor(buf, py * w + px, options);
              for (const m of [byColor.data, flood.data]) {
                for (let i = 0; i < m.length; i += 1) hash = (Math.imul(hash, 31) + Math.round(m[i]! * 255)) >>> 0;
              }
            }
          }
        }
      }
    }
    expect(hash).toBe(3901445985);
  });
});
