import { describe, expect, it } from 'vitest';
import { applyCutoutDetailMask, cutoutBorderStatistics, cutoutDetailMask, preserveAttachedCutoutParts, removeEnclosedBackground } from './cutoutDetails';
import { plainBackgroundCutout } from './plainBackgroundCutout';

function photo(size = 100) {
  const data = new Uint8Array(size * size * 4).fill(255), alpha = new Uint8Array(size * size);
  const paint = (x: number, y: number, value: number, subject = true) => {
    const i = y * size + x;
    data.set([value, value, value, 255], i * 4); alpha[i] = subject ? 255 : 0;
  };
  for (let y = 15; y < 85; y += 1) for (let x = 20; x < 70; x += 1) paint(x, y, 80);
  return { width: size, height: size, data, alpha, paint };
}

describe('conservative cutout details', () => {
  it('applies signed detail corrections without changing any unrelated full-size mask byte', () => {
    const before = new Uint8Array(64).fill(80), after = before.slice();
    after[3 * 8 + 3] = 255; after[5 * 8 + 5] = 0;
    const details = cutoutDetailMask(8, 8, before, after)!;
    const full = new Uint8Array(16 * 16).fill(80);
    full[11 * 16 + 11] = 255;
    applyCutoutDetailMask(full, 16, 16, details);
    expect(full[7 * 16 + 7]).toBeGreaterThan(80);
    expect(full[11 * 16 + 11]).toBeLessThan(255);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      if (x < 4 || x > 12 || y < 4 || y > 12) expect(full[y * 16 + x]).toBe(80);
    }
    const native = before.slice(); applyCutoutDetailMask(native, 8, 8, details);
    expect(native).toEqual(after);
    expect(cutoutDetailMask(8, 8, before, before)).toBeNull();
  });
  it.each(['ring', 'lace triangle'] as const)('opens an enclosed %s with the border colour and a strong contour', shape => {
    const source = photo();
    for (let y = 34; y <= 60; y += 1) for (let x = 32; x <= 58; x += 1) {
      if (shape === 'ring' ? (x - 45) ** 2 + (y - 47) ** 2 < 11 ** 2 : y >= 35 && y <= 58 && Math.abs(x - 45) <= (y - 35) / 2) source.paint(x, y, 255);
    }
    const before = source.data.slice();
    const mask = plainBackgroundCutout(source)!;
    expect(mask).not.toBeNull(); expect(mask[48 * 100 + 45]).toBe(0);
    expect(mask[25 * 100 + 45]).toBe(255); expect(source.data).toEqual(before);
  });
  it('retains an admitted original mask when opening an ambiguous island would fail connectivity admission', () => {
    const source = photo();
    for (let y = 20; y < 40; y += 1) for (let x = 75; x < 90; x += 1) source.paint(x, y, 80);
    for (let y = 29; y < 65; y += 1) for (let x = 27; x < 64; x += 1) {
      if ((x - 45) ** 2 + (y - 47) ** 2 < 17 ** 2) source.paint(x, y, 255);
    }
    const mask = plainBackgroundCutout(source);
    expect(mask).not.toBeNull();
    expect(mask![47 * 100 + 45]).toBe(255);
  });
  it.each(['white shoe', 'ceramic highlight', 'label', 'textured white', 'different white'] as const)('preserves a %s inside the product', kind => {
    const source = photo();
    for (let y = 30; y < 65; y += 1) for (let x = 28; x < 63; x += 1) {
      const r = Math.hypot(x - 45, y - 47);
      const value = kind === 'white shoe' || kind === 'ceramic highlight'
        ? Math.round(255 - Math.max(0, r - 9) * 2)
        : kind === 'different white' ? 250 : kind === 'textured white' ? 253 + (x + y) % 3 : 255;
      if (r < 15 || kind === 'label') source.paint(x, y, value);
    }
    const normalized = Float32Array.from(source.alpha, value => value / 255);
    removeEnclosedBackground(source, normalized, cutoutBorderStatistics(source)!);
    expect(normalized[47 * 100 + 45]).toBe(1);
  });
  it.each([255, 180])('recovers a small sharp tag touching a subject edge with alpha %s, without growing into the background', edgeAlpha => {
    const source = photo();
    for (let y = 42; y < 48; y += 1) for (let x = 70; x < 75; x += 1) source.paint(x, y, 20, false);
    for (let y = 42; y < 48; y += 1) source.alpha[y * 100 + 69] = edgeAlpha;
    const before = source.alpha.slice();
    const result = preserveAttachedCutoutParts(source, source.alpha);
    expect(result[45 * 100 + 73]).toBe(255);
    expect(result[45 * 100 + 76]).toBe(0);
    expect(source.alpha).toEqual(before);
  });
  it.each(['detached', 'low contrast', 'large'] as const)('does not add a %s background component', kind => {
    const source = photo();
    const startX = kind === 'detached' ? 72 : 70;
    for (let y = 40; y < (kind === 'large' ? 70 : 46); y += 1) for (let x = startX; x < (kind === 'large' ? 95 : startX + 5); x += 1) source.paint(x, y, kind === 'low contrast' ? 240 : 20, false);
    const result = preserveAttachedCutoutParts(source, source.alpha);
    expect(result).toEqual(source.alpha);
  });
});
