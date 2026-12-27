import { describe, expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { fillContentAware } from './contentAwareFill';
import { isFeatheredCoverage, softRim, type SoftRimResult } from './softRim';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from './textureFill';

const clamp = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

function skyImage(
  w: number,
  h: number,
  at: (x: number, y: number, base: readonly [number, number, number]) => readonly [number, number, number, number],
  grain = 2,
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  const rand = mulberry32(7);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const base = [148 + 18 * (x / w - 0.5), 182 + 10 * (y / h - 0.5), 218] as const;
    const [r, g, b, a] = at(x, y, base);
    const n = (rand() - 0.5) * grain;
    const o = (y * w + x) * 4;
    data[o] = clamp(r + n); data[o + 1] = clamp(g + n); data[o + 2] = clamp(b + n); data[o + 3] = a;
  }
  return data;
}

function circleHole(w: number, h: number, cx: number, cy: number, radius: number): Uint8Array {
  const state = new Uint8Array(w * h).fill(FILL_KNOWN);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (Math.hypot(x - cx, y - cy) <= radius) state[y * w + x] = FILL_HOLE;
  }
  return state;
}

function strengthMap(rim: SoftRimResult): Map<number, number> {
  const map = new Map<number, number>();
  for (let i = 0; i < rim.pixels.length; i += 1) map.set(rim.pixels[i]!, rim.strength[i]!);
  return map;
}

describe('softRim', () => {
  it('detects a soiled rim on calm sloped ground within strict 24 px / 15% caps, fades over 4 px, and clears the stain', () => {
    const W = 320, H = 320, cx = 160, cy = 160, stainR = 70, fade = 22, selR = 58;
    const pixels = skyImage(W, H, (x, y, [r, g, b]) => {
      const dist = Math.hypot(x - cx, y - cy);
      const a = dist >= stainR ? 0 : dist <= stainR - fade ? 1 : (stainR - dist) / fade;
      return [r * (1 - a) + 142 * a, g * (1 - a) + 144 * a, b * (1 - a) + 146 * a, 255];
    });
    const state = circleHole(W, H, cx, cy, selR);
    const rim = softRim(pixels, state, { w: W, h: H });
    // Diameter is 117 -> 15% cap is 17 px (strictly <= min(24, floor(0.15 * shorter))).
    expect(rim.grow).toBeGreaterThanOrEqual(12);
    expect(rim.grow).toBeLessThanOrEqual(17);
    const map = strengthMap(rim);
    expect(map.get(cy * W + cx + selR + 4)).toBe(1);
    const tail = map.get(cy * W + cx + selR + rim.grow - 2) ?? 0;
    expect(tail).toBeGreaterThan(0);
    expect(tail).toBeLessThan(1);

    // Filling the grown hole leaves the sky clean (mean blue error < 3 levels vs true sky).
    const grown = state.slice();
    for (let i = 0; i < rim.pixels.length; i += 1) if (rim.strength[i]! > 0) grown[rim.pixels[i]!] = FILL_HOLE;
    const filled = fillContentAware({ width: W, height: H, data: pixels.slice() }, grown, { seed: 1 })!;
    let sum = 0, n = 0;
    for (let y = cy - stainR; y <= cy + stainR; y += 1) for (let x = cx - stainR; x <= cx + stainR; x += 1) {
      if (Math.hypot(x - cx, y - cy) > stainR) continue;
      sum += Math.abs(filled[(y * W + x) * 4 + 2]! - 218);
      n += 1;
    }
    expect(sum / n).toBeLessThan(3);

    // Strict caps on 200x200 (<= 24), 100x100 (<= 15), and 50x50 (<= 7).
    for (const [side, overhang, cap] of [[200, 26, 24], [100, 18, 15], [50, 8, 7]] as const) {
      const sw = side + 180, sh = side + 180, sc = sw >> 1, r = side / 2;
      const big = skyImage(sw, sh, (x, y, [br, bg, bb]) => {
        const d = Math.hypot(x - sc, y - sc), outer = r + overhang, fadeW = Math.max(18, overhang + 4);
        const a = d >= outer ? 0 : d <= outer - fadeW ? 1 : (outer - d) / fadeW;
        return [br * (1 - a) + 142 * a, bg * (1 - a) + 144 * a, bb * (1 - a) + 146 * a, 255];
      });
      const res = softRim(big, circleHole(sw, sh, sc, sc, r - 0.5), { w: sw, h: sh });
      expect(res.grow).toBeGreaterThan(0);
      expect(res.grow).toBeLessThanOrEqual(cap);
    }
  });

  it('returns 0 on a calm clean rim, a crisp bird selected exactly, textured ground, and an object casting a soft shadow', () => {
    const W = 300, H = 300, cx = 150, cy = 150, r = 50;
    const state = circleHole(W, H, cx, cy, r);
    // Clean calm sky.
    expect(softRim(skyImage(W, H, (_x, _y, base) => [...base, 255]), state, { w: W, h: H }).grow).toBe(0);
    // Crisp dark bird selected exactly (with 1 px anti-aliasing).
    const bird = skyImage(W, H, (x, y, [sr, sg, sb]) => {
      const a = Math.max(0, Math.min(1, r + 0.5 - Math.hypot(x - cx, y - cy)));
      return [sr * (1 - a) + 25 * a, sg * (1 - a) + 28 * a, sb * (1 - a) + 32 * a, 255];
    });
    expect(softRim(bird, state, { w: W, h: H }).grow).toBe(0);
    // Textured checkered ground (high 4x4 block variance even though sector means match).
    const textured = skyImage(W, H, (x, y, [sr, sg, sb]) => {
      const bump = (((x >> 2) + (y >> 2)) & 1) ? 24 : -24;
      return [sr + bump, sg + bump, sb + bump, 255];
    }, 0);
    expect(softRim(textured, state, { w: W, h: H }).grow).toBe(0);
    // Medium-tone object on a calm wall casting an 18 px soft ambient shadow (slope step at the outline).
    const shadowWall = skyImage(W, H, (x, y) => {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= r) return [185, 182, 178, 255];
      if (d < r + 18) {
        const t = (d - r) / 18;
        return [197 + 18 * t, 194 + 18 * t, 190 + 18 * t, 255];
      }
      return [215, 212, 208, 255];
    });
    expect(softRim(shadowWall, state, { w: W, h: H }).grow).toBe(0);
  });

  it('keeps enclosed unselected islands untouched, spares a crisp bird beside a stain, and handles multi-part selections', () => {
    // 1. Donut selection: R=72 minus R=14 interior moon island stays untouched (0 island pixels written).
    const W = 340, H = 340, cx = 170, cy = 170, stainR = 84, fade = 22, outerR = 72, innerR = 14;
    const donutPixels = skyImage(W, H, (x, y, [r, g, b]) => {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= innerR) return [242, 240, 234, 255];
      const a = d >= stainR ? 0 : d <= stainR - fade ? 1 : (stainR - d) / fade;
      return [r * (1 - a) + 142 * a, g * (1 - a) + 144 * a, b * (1 - a) + 146 * a, 255];
    });
    const donutState = circleHole(W, H, cx, cy, outerR);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      if (Math.hypot(x - cx, y - cy) <= innerR) donutState[y * W + x] = FILL_KNOWN;
    }
    const donutRim = softRim(donutPixels, donutState, { w: W, h: H });
    expect(donutRim.grow).toBeGreaterThanOrEqual(10);
    for (let i = 0; i < donutRim.pixels.length; i += 1) {
      const p = donutRim.pixels[i]!, y = (p / W) | 0, x = p - y * W;
      expect(Math.hypot(x - cx, y - cy)).toBeGreaterThan(innerR);
    }

    // 2. Crisp 10x8 dark bird sitting 8 px beside a sky stain receives 0 strength across sector boundaries.
    for (const yShift of [6, 14, 22]) {
      const bx0 = cx + 58 + 8, by0 = cy + yShift;
      const withBird = skyImage(W, H, (x, y, [r, g, b]) => {
        if (x >= bx0 && x < bx0 + 10 && y >= by0 && y < by0 + 8) return [25, 25, 30, 255];
        const d = Math.hypot(x - cx, y - cy);
        const a = d >= 72 ? 0 : d <= 50 ? 1 : (72 - d) / 22;
        return [r * (1 - a) + 142 * a, g * (1 - a) + 144 * a, b * (1 - a) + 146 * a, 255];
      });
      const birdRim = softRim(withBird, circleHole(W, H, cx, cy, 58), { w: W, h: H });
      expect(birdRim.grow).toBeGreaterThan(0);
      const map = strengthMap(birdRim);
      for (let y = by0; y < by0 + 8; y += 1) for (let x = bx0; x < bx0 + 10; x += 1) {
        expect(map.get(y * W + x) ?? 0).toBe(0);
      }
      // Strength tapers smoothly beside the blocked sector (no 1.0 -> 0.0 radial cliff).
      let maxStep = 0;
      for (let y = cy - 75; y < cy + 75; y += 1) for (let x = cx; x < cx + 75; x += 1) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < 60 || d > 72) continue;
        const s = map.get(y * W + x) ?? 0;
        maxStep = Math.max(maxStep, Math.abs(s - (map.get(y * W + x + 1) ?? 0)), Math.abs(s - (map.get((y + 1) * W + x) ?? 0)));
      }
      expect(maxStep).toBeLessThan(0.7);
    }

    // 2b. Gently curved sky (6-level haze on one side) still clears the stain rim on that side too.
    const curvedSky = skyImage(W, H, (x, y, [r, g, b]) => {
      const haze = x > cx + 50 ? Math.min(6.5, (x - (cx + 50)) * 0.09) : 0;
      const d = Math.hypot(x - cx, y - cy);
      const a = d >= 72 ? 0 : d <= 50 ? 1 : (72 - d) / 22;
      return [r - haze * (1 - a) - (r - 142) * a, g - haze * (1 - a) - (g - 144) * a, b - haze * (1 - a) - (b - 146) * a, 255];
    });
    const curvedRim = softRim(curvedSky, circleHole(W, H, cx, cy, 58), { w: W, h: H });
    expect(strengthMap(curvedRim).get(cy * W + cx + 64)).toBe(1);

    // 3. Multi-part selection (two Shift+selected sky stains 260 px apart) clears both rims.
    const MW = 640, MH = 320, c1 = 190, c2 = 450, cy2 = 160;
    const twoStains = skyImage(MW, MH, (x, y, [r, g, b]) => {
      const d = Math.min(Math.hypot(x - c1, y - cy2), Math.hypot(x - c2, y - cy2));
      const a = d >= 70 ? 0 : d <= 48 ? 1 : (70 - d) / 22;
      return [r * (1 - a) + 142 * a, g * (1 - a) + 144 * a, b * (1 - a) + 146 * a, 255];
    });
    const twoState = new Uint8Array(MW * MH).fill(FILL_KNOWN);
    for (let y = 0; y < MH; y += 1) for (let x = 0; x < MW; x += 1) {
      if (Math.hypot(x - c1, y - cy2) <= 56 || Math.hypot(x - c2, y - cy2) <= 56) twoState[y * MW + x] = FILL_HOLE;
    }
    const twoRim = softRim(twoStains, twoState, { w: MW, h: MH });
    const twoMap = strengthMap(twoRim);
    expect(twoRim.grow).toBeGreaterThanOrEqual(12);
    expect(twoMap.get(cy2 * MW + c1 + 60)).toBe(1);
    expect(twoMap.get(cy2 * MW + c2 + 60)).toBe(1);
  });

  it('returns 0 when an edge runs into the hole, or when clear pixels or the photo border lie in the band', () => {
    const W = 300, H = 300, cx = 150, cy = 150, stainR = 62, fade = 18, selR = 50;
    const state = circleHole(W, H, cx, cy, selR);
    // Horizon / wall-floor edge crossing the hole beneath a stain.
    const withHorizon = skyImage(W, H, (x, y, [r, g, b]) => {
      if (y > cy + 20) return [120, 95, 70, 255];
      const dist = Math.hypot(x - cx, y - cy);
      const a = dist >= stainR ? 0 : dist <= stainR - fade ? 1 : (stainR - dist) / fade;
      return [r * (1 - a) + 142 * a, g * (1 - a) + 144 * a, b * (1 - a) + 146 * a, 255];
    });
    expect(softRim(withHorizon, state, { w: W, h: H }).grow).toBe(0);

    // Thin dark pole running straight into the hole.
    const withPole = skyImage(W, H, (x, y, [r, g, b]) => {
      if (Math.abs(x - cx) <= 2 && y >= cy) return [24, 24, 28, 255];
      const dist = Math.hypot(x - cx, y - cy);
      const a = dist >= stainR ? 0 : dist <= stainR - fade ? 1 : (stainR - dist) / fade;
      return [r * (1 - a) + 142 * a, g * (1 - a) + 144 * a, b * (1 - a) + 146 * a, 255];
    });
    expect(softRim(withPole, state, { w: W, h: H }).grow).toBe(0);

    // Clear pixel inside the added band aborts growth.
    const stained = skyImage(W, H, (x, y, [r, g, b]) => {
      const dist = Math.hypot(x - cx, y - cy);
      const a = dist >= stainR ? 0 : dist <= stainR - fade ? 1 : (stainR - dist) / fade;
      return [r * (1 - a) + 142 * a, g * (1 - a) + 144 * a, b * (1 - a) + 146 * a, 255];
    });
    const withClear = state.slice();
    withClear[cy * W + cx + selR + 4] = FILL_IGNORED;
    expect(softRim(stained, withClear, { w: W, h: H }).grow).toBe(0);

    // Photo border right beside the hole aborts growth.
    const nearEdge = circleHole(W, H, cx, selR + 4, selR);
    expect(softRim(stained, nearEdge, { w: W, h: H }).grow).toBe(0);

    // A distant feature in the outer annulus (e.g. a mountain below a sky stain) does not block clearing the rim.
    const aboveMountain = skyImage(W, H, (x, y, [r, g, b]) => {
      if (y > cy + selR + 24 && Math.abs(x - cx) < 60) return [90, 82, 78, 255];
      const dist = Math.hypot(x - cx, y - cy);
      const a = dist >= stainR ? 0 : dist <= stainR - fade ? 1 : (stainR - dist) / fade;
      return [r * (1 - a) + 142 * a, g * (1 - a) + 144 * a, b * (1 - a) + 146 * a, 255];
    });
    expect(softRim(aboveMountain, state, { w: W, h: H }).grow).toBeGreaterThanOrEqual(10);
  });

  it('distinguishes a feathered selection from a single anti-aliased boundary ring', () => {
    const w = 40, h = 40;
    const aa = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      aa[y * w + x] = Math.max(0, Math.min(1, 14.5 - Math.hypot(x - 20, y - 20)));
    }
    expect(isFeatheredCoverage(aa, w, h)).toBe(false);
    const feathered = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      feathered[y * w + x] = Math.max(0, Math.min(1, (16 - Math.hypot(x - 20, y - 20)) / 4));
    }
    expect(isFeatheredCoverage(feathered, w, h)).toBe(true);
  });
});
