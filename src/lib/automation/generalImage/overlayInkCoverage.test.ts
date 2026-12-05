import { describe, expect, it } from 'vitest';
import { completeOverlayInkCoverage, groundMarkStrokeWithInkCoverage, type OverlayInkCoverageCounters } from './overlayInkCoverage';
import { extractSurroundContrastMarkMask } from './sceneModelAnalysis';
import { buildDamageSourceExclusion } from './damageDetectors';
import { repairSurgicalDamage } from './surgicalRepair';

const W = 160;
const H = 120;
const RED = [214, 120, 108] as const;
const DARK = [24, 24, 26] as const;
const WHITE = [255, 255, 255] as const;

function scene() {
  const data = new Uint8Array(W * H * 4);
  const set = (x: number, y: number, rgb: readonly number[]) => {
    const o = (y * W + x) * 4;
    data[o] = rgb[0]!; data[o + 1] = rgb[1]!; data[o + 2] = rgb[2]!; data[o + 3] = 255;
  };
  // Dark cabinet on the left half, white backdrop on the right.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, x < 80 ? DARK : WHITE);
  // Door-number tag on the cabinet: white plate with a dark numeral.
  for (let y = 20; y < 32; y++) for (let x = 20; x < 30; x++) set(x, y, WHITE);
  for (let y = 23; y < 29; y++) for (let x = 24; x < 26; x++) set(x, y, DARK);
  // A red lock indicator on the cabinet that is product detail, not lettering.
  for (let y = 96; y < 102; y++) for (let x = 10; x < 16; x++) set(x, y, [200, 40, 40]);
  // Red diagonal stroke crossing from the cabinet onto the backdrop.
  const ink = new Uint8Array(W * H);
  for (let y = 40; y < 90; y++) {
    for (let x = 40; x < 140; x++) {
      const d = Math.abs((x - 40) * 0.5 - (y - 40));
      if (d < 6) { set(x, y, RED); ink[y * W + x] = 1; }
    }
  }
  return { image: { width: W, height: H, data }, ink };
}

/** The detector's footprint with a hole inside the stroke and the backdrop end of the stroke missing. */
function partialMask(ink: Uint8Array) {
  const core = new Uint8Array(W * H);
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < ink.length; i++) {
    const x = i % W, y = (i - x) / W;
    if (!ink[i] || x >= 120) continue;
    if (x >= 96 && x < 102 && y >= 64 && y < 72) continue; // hole
    core[i] = 255;
  }
  for (let i = 0; i < core.length; i++) {
    if (!core[i]) continue;
    const x = i % W, y = (i - x) / W;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < W && ny >= 0 && ny < H) mask[ny * W + nx] = 255;
    }
  }
  return { mask, core };
}

const BOX = { x: 4, y: 10, width: 150, height: 100 };

describe('completeOverlayInkCoverage', () => {
  it('adds the missed hole and the off-product stroke end, and nothing else', () => {
    const { image, ink } = scene();
    const partial = partialMask(ink);
    const counters: OverlayInkCoverageCounters = { reached: 0, inkModelled: 0, grown: 0, refusedTooLarge: 0 };
    const result = completeOverlayInkCoverage(image, partial, BOX, counters);
    expect(result).not.toBeNull();
    expect(counters).toEqual({ reached: 1, inkModelled: 1, grown: 1, refusedTooLarge: 0 });
    let missedInk = 0;
    for (let i = 0; i < ink.length; i++) {
      const x = i % W;
      if (ink[i] && x >= BOX.x && x < BOX.x + BOX.width && result!.mask[i]! < 128) missedInk++;
    }
    expect(missedInk).toBe(0);
    // Door tag and red lock stay outside the grown mask byte for byte.
    for (let y = 20; y < 32; y++) for (let x = 20; x < 30; x++) expect(result!.mask[y * W + x]).toBe(partial.mask[y * W + x]);
    for (let y = 96; y < 102; y++) for (let x = 10; x < 16; x++) expect(result!.mask[y * W + x]).toBe(0);
    // Every added pixel is ink or within the 2 px collar of added ink.
    for (let i = 0; i < ink.length; i++) {
      if (result!.mask[i]! < 128 || partial.mask[i]! >= 128) continue;
      const x = i % W, y = (i - x) / W;
      let nearInk = false;
      for (let dy = -2; dy <= 2 && !nearInk; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && nx < W && ny >= 0 && ny < H && ink[ny * W + nx]) { nearInk = true; break; }
      }
      expect(nearInk).toBe(true);
    }
  });

  it('never grows past the seed box', () => {
    const { image, ink } = scene();
    const box = { x: 4, y: 10, width: 120, height: 100 };
    const result = completeOverlayInkCoverage(image, partialMask(ink), box)!;
    for (let y = 0; y < H; y++) for (let x = box.x + box.width; x < W; x++) expect(result.mask[y * W + x]).toBe(0);
  });

  it('returns null when the mark is already fully covered', () => {
    const { image, ink } = scene();
    const core = Uint8Array.from(ink, v => (v ? 255 : 0));
    expect(completeOverlayInkCoverage(image, { mask: core, core }, BOX)).toBeNull();
  });

  it('returns null for a neutral mark (no ink model)', () => {
    const { image, ink } = scene();
    for (let i = 0; i < ink.length; i++) {
      if (!ink[i]) continue;
      image.data[i * 4] = 140; image.data[i * 4 + 1] = 140; image.data[i * 4 + 2] = 140;
    }
    expect(completeOverlayInkCoverage(image, partialMask(ink), BOX)).toBeNull();
  });

  it('refuses a same-colour surface far larger than the grounded lettering', () => {
    const { image, ink } = scene();
    const tiny = new Uint8Array(W * H);
    for (let y = 60; y < 64; y++) for (let x = 78; x < 82; x++) if (ink[y * W + x]) tiny[y * W + x] = 255;
    const counters: OverlayInkCoverageCounters = { reached: 0, inkModelled: 0, grown: 0, refusedTooLarge: 0 };
    // Too few saturated core pixels to model ink: no growth at all.
    expect(completeOverlayInkCoverage(image, { mask: tiny, core: tiny }, BOX, counters)).toBeNull();
    expect(counters.grown).toBe(0);
  });
});

describe('mark-stroke grounding with ink coverage', () => {
  it('covers every ink pixel of the stroke inside the seed box', () => {
    const { image, ink } = scene();
    const grounded = groundMarkStrokeWithInkCoverage(image, BOX);
    expect(grounded).not.toBeNull();
    let missed = 0;
    for (let i = 0; i < ink.length; i++) {
      const x = i % W, y = (i - x) / W;
      if (ink[i] && x >= BOX.x && x < BOX.x + BOX.width && y >= BOX.y && y < BOX.y + BOX.height && grounded!.mask[i]! < 128) missed++;
    }
    expect(missed).toBe(0);
  });

  it('is byte-identical to the detector when nothing is missing', () => {
    const { image } = scene();
    const plain = extractSurroundContrastMarkMask(image, BOX)!;
    expect(plain).not.toBeNull();
    expect(completeOverlayInkCoverage(image, plain, BOX)).toBeNull();
    const grounded = groundMarkStrokeWithInkCoverage(image, BOX)!;
    expect(Buffer.from(grounded.mask).equals(Buffer.from(plain.mask))).toBe(true);
    expect(Buffer.from(grounded.core).equals(Buffer.from(plain.core))).toBe(true);
  });
});

/** Twin-rail fallback: the mask covers the whole stroke, the core misses part of its middle. */
function twinRail(ink: Uint8Array) {
  const mask = new Uint8Array(W * H);
  const core = new Uint8Array(W * H);
  for (let i = 0; i < ink.length; i++) {
    if (!ink[i]) continue;
    const x = i % W, y = (i - x) / W;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < W && ny >= 0 && ny < H) mask[ny * W + nx] = 255;
    }
    // The core keeps both rails but drops the stroke middle where it crosses onto the backdrop.
    const d = Math.abs((x - 40) * 0.5 - (y - 40));
    if (d >= 2 || x < 84 || x >= 124) core[i] = 255;
  }
  return { mask, core };
}

describe('mark core completion inside the mask', () => {
  it('moves same-ink pixels the core missed into the core without growing the mask', () => {
    const { image, ink } = scene();
    const rails = twinRail(ink);
    const result = completeOverlayInkCoverage(image, rails, BOX);
    expect(result).not.toBeNull();
    expect(result!.addedInkPixels).toBe(0);
    expect(result!.addedCorePixels).toBeGreaterThan(0);
    expect(Buffer.from(result!.mask).equals(Buffer.from(rails.mask))).toBe(true);
    for (let i = 0; i < ink.length; i++) {
      const x = i % W, y = (i - x) / W;
      const inside = x >= BOX.x && x < BOX.x + BOX.width && y >= BOX.y && y < BOX.y + BOX.height;
      if (ink[i] && inside) expect(result!.core[i]).toBe(255);
      if (!ink[i]) expect(result!.core[i]).toBe(rails.core[i]);
    }
    // The red lock and the door tag never join the core.
    for (let y = 96; y < 102; y++) for (let x = 10; x < 16; x++) expect(result!.core[y * W + x]).toBe(0);
    for (let y = 20; y < 32; y++) for (let x = 20; x < 30; x++) expect(result!.core[y * W + x]).toBe(0);
  });

  it('keeps the surgical source check from painting removed lettering back (C04 M fragments)', () => {
    const { image, ink } = scene();
    const rails = twinRail(ink);
    // A clean removal: every masked pixel is rebuilt from its own side of the cabinet edge.
    const draft = { width: W, height: H, data: image.data.slice() };
    for (let i = 0; i < rails.mask.length; i++) {
      if (!rails.mask[i]) continue;
      const x = i % W;
      draft.data.set(x < 80 ? DARK : WHITE, i * 4);
    }
    const allowed = rails.mask.slice();
    const residualInk = (core: Uint8Array) => {
      const sourceExclusion = buildDamageSourceExclusion(image, draft, core, allowed, 0);
      const repaired = repairSurgicalDamage({ source: image, draft, authorizedWriteMask: allowed, markCore: core, sourceExclusion, sigmaFlat: 0 });
      let red = 0;
      for (let i = 0; i < ink.length; i++) {
        const o = i * 4, d = repaired.raster.data;
        if (d[o]! - Math.max(d[o + 1]!, d[o + 2]!) > 50) red++;
      }
      return red;
    };
    const lockPixels = 36;
    expect(residualInk(rails.core)).toBeGreaterThan(lockPixels);
    expect(residualInk(completeOverlayInkCoverage(image, rails, BOX)!.core)).toBe(lockPixels);
  });
});
