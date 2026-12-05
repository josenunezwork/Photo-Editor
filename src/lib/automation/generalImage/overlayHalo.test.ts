import { describe, expect, it } from 'vitest';

import { measureOverlayHalo, type OverlayHaloCounters } from './overlayHalo';

const W = 220, H = 120;

interface Scene { data: Uint8ClampedArray; core: Uint8Array; ring: Uint8Array; shadow: Uint8Array; digit: Uint8Array; seam: Uint8Array; allowed: Uint8Array }

function rect(mask: Uint8Array, x0: number, y0: number, x1: number, y1: number) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * W + x] = 1;
}

function dilate(mask: Uint8Array, r: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x]) continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < W && ny >= 0 && ny < H) out[ny * W + nx] = 1;
    }
  }
  return out;
}

/** Red lettering with a light outline and a (4,4) drop shadow over a grey panel and a dark cavity. */
function scene({ outline = true, shadow = true, ink = [220, 40, 40] as readonly number[], seamX = -1, shade = 0.55 } = {}): Scene {
  const core = new Uint8Array(W * H);
  // Five thick glyph strokes straddling the grey/dark boundary at x = 110.
  rect(core, 30, 30, 42, 80); rect(core, 30, 30, 70, 40); rect(core, 85, 30, 97, 80);
  rect(core, 120, 30, 132, 80); rect(core, 120, 70, 160, 80);
  const ringMask = outline ? dilate(core, 2).map((v, i) => v && !core[i] ? 1 : 0) : new Uint8Array(W * H);
  const glyph = dilate(core, outline ? 2 : 0);
  const shadowMask = new Uint8Array(W * H);
  if (shadow) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = x - 4, sy = y - 4;
      if (sx >= 0 && sy >= 0 && glyph[sy * W + sx] && !glyph[y * W + x]) shadowMask[y * W + x] = 1;
    }
  }
  const digit = new Uint8Array(W * H);
  rect(digit, 185, 40, 192, 60); rect(digit, 192, 40, 200, 44);
  // A one-pixel door seam segment lying wholly inside the shadow, enclosed by lettering and its shadow.
  const seam = new Uint8Array(W * H);
  if (seamX >= 0) rect(seam, seamX, 50, seamX + 1, 76);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, o = i * 4;
    let v = x < 110 ? 150 : 40;
    v += ((x * 7 + y * 13) % 5) - 2;
    let rgb = [v, v, v];
    if (seam[i]) rgb = rgb.map(c => c * 0.75);
    if (shadowMask[i]) rgb = rgb.map(c => c * shade);
    if (ringMask[i]) rgb = [236, 236, 236];
    if (core[i]) rgb = [...ink];
    if (digit[i]) rgb = [20, 20, 20];
    data[o] = rgb[0]!; data[o + 1] = rgb[1]!; data[o + 2] = rgb[2]!; data[o + 3] = 255;
  }
  const allowed = new Uint8Array(W * H).fill(255);
  return { data, core: core.map(v => v ? 255 : 0), ring: ringMask, shadow: shadowMask, digit, seam, allowed };
}

/** Plain lettering (no outline, no shadow) with anti-aliased edges: the ink's coverage falls off over two pixels. */
function antiAliasedScene(ink: readonly number[], shadow = false): Scene {
  const base = scene({ outline: false, shadow, ink });
  const hard = base.core.map(v => v ? 1 : 0);
  // Coverage = mean of the hard glyph over a 3x3 window, applied twice (soft, roughly two-pixel edge).
  const blur = (m: Float32Array) => {
    const out = new Float32Array(m.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && nx < W && ny >= 0 && ny < H) { sum += m[ny * W + nx]!; n++; }
      }
      out[y * W + x] = sum / n;
    }
    return out;
  };
  const alpha = blur(blur(Float32Array.from(hard)));
  const data = new Uint8ClampedArray(base.data);
  const core = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const a = alpha[i]!;
    if (base.digit[i]) continue;
    const o = i * 4, x = i % W, y = (i - x) / W;
    const v = (x < 110 ? 150 : 40) + ((x * 7 + y * 13) % 5) - 2;
    // Ground under the ink: the plain panel inside the glyph, the (possibly shadowed) scene outside it.
    for (let c = 0; c < 3; c++) data[o + c] = Math.round(a * ink[c]! + (1 - a) * (hard[i] ? v : base.data[o + c]!));
    // A detector keeps pixels at least half covered by the ink.
    if (a >= 0.5) core[i] = 255;
  }
  return { ...base, data, core };
}

function coverage(halo: Uint8Array, mask: Uint8Array) {
  let hit = 0, total = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { total++; if (halo[i]) hit++; }
  return total ? hit / total : 1;
}

describe('measureOverlayHalo', () => {
  it('covers the light outline ring and the drop shadow of red lettering over grey and dark ground', () => {
    const s = scene();
    const counters: OverlayHaloCounters = { reached: 0, chromatic: 0, measured: 0 };
    const measured = measureOverlayHalo({ width: W, height: H, data: s.data }, s.core, s.allowed, counters);
    expect(measured).not.toBeNull();
    expect(counters).toEqual({ reached: 1, chromatic: 1, measured: 1 });
    expect(measured!.ringSign).toBe(1);
    expect(measured!.ringWidth).toBeGreaterThanOrEqual(2);
    // The outlined glyph casts the shadow, so the core's offset is only known to within the ring width.
    expect(Math.abs(measured!.shadowOffset!.dx - 4)).toBeLessThanOrEqual(2);
    expect(Math.abs(measured!.shadowOffset!.dy - 4)).toBeLessThanOrEqual(2);
    expect(coverage(measured!.halo, s.ring)).toBeGreaterThan(0.95);
    expect(coverage(measured!.halo, s.shadow)).toBeGreaterThan(0.9);
    // The nearby door number and the core itself are never halo.
    expect(coverage(measured!.halo, s.digit)).toBe(0);
    expect(coverage(measured!.halo, s.core)).toBe(0);
    // Nothing outside ring and shadow joins.
    let stray = 0;
    for (let i = 0; i < W * H; i++) if (measured!.halo[i] && !s.ring[i] && !s.shadow[i]) stray++;
    expect(stray).toBe(0);
  });

  it('measures a shadow without an outline', () => {
    const s = scene({ outline: false });
    const measured = measureOverlayHalo({ width: W, height: H, data: s.data }, s.core, s.allowed);
    expect(measured?.shadowOffset).toEqual({ dx: 4, dy: 4 });
    expect(measured!.ringWidth).toBe(0);
    expect(coverage(measured!.halo, s.shadow)).toBeGreaterThan(0.9);
    expect(coverage(measured!.halo, s.digit)).toBe(0);
  });

  it('stays inside the write scope', () => {
    const s = scene();
    const allowed = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) allowed[i] = i % W < 100 ? 255 : 0;
    const measured = measureOverlayHalo({ width: W, height: H, data: s.data }, s.core, allowed)!;
    for (let i = 0; i < W * H; i++) if (measured.halo[i]) expect(i % W).toBeLessThan(100);
  });

  it('leaves anti-aliased plain lettering alone: no ring or shadow is measured from its soft edge', () => {
    for (const ink of [[220, 40, 40], [235, 150, 150]] as const) {
      const s = antiAliasedScene(ink);
      const counters: OverlayHaloCounters = { reached: 0, chromatic: 0, measured: 0 };
      const measured = measureOverlayHalo({ width: W, height: H, data: s.data }, s.core, s.allowed, counters);
      expect(counters.chromatic).toBe(1);
      expect(measured).toBeNull();
    }
    // The same soft-edged lettering with a drop shadow still measures the shadow.
    const shadowed = antiAliasedScene([220, 40, 40], true);
    const measured = measureOverlayHalo({ width: W, height: H, data: shadowed.data }, shadowed.core, shadowed.allowed);
    expect(measured?.shadowOffset).toEqual({ dx: 4, dy: 4 });
    expect(coverage(measured!.halo, shadowed.shadow)).toBeGreaterThan(0.85);
    expect(coverage(measured!.halo, shadowed.digit)).toBe(0);
  });

  it('keeps a seam crossing the drop shadow out of the halo', () => {
    const s = scene({ outline: false, seamX: 44, shade: 0.8 });
    const measured = measureOverlayHalo({ width: W, height: H, data: s.data }, s.core, s.allowed)!;
    expect(measured.shadowOffset).not.toBeNull();
    expect(coverage(measured.halo, s.seam)).toBe(0);
    expect(coverage(measured.halo, s.shadow.map((v, i) => v && !s.seam[i] ? 1 : 0))).toBeGreaterThan(0.85);
  });

  it('returns null for plain lettering, neutral marks and too-small cores', () => {
    const plain = scene({ outline: false, shadow: false });
    expect(measureOverlayHalo({ width: W, height: H, data: plain.data }, plain.core, plain.allowed)).toBeNull();
    const neutral = scene({ ink: [30, 30, 30] });
    expect(measureOverlayHalo({ width: W, height: H, data: neutral.data }, neutral.core, neutral.allowed)).toBeNull();
    const tiny = scene();
    const core = new Uint8Array(W * H); rect(core, 30, 30, 40, 40);
    expect(measureOverlayHalo({ width: W, height: H, data: tiny.data }, core.map(v => v ? 255 : 0), tiny.allowed)).toBeNull();
  });
});
