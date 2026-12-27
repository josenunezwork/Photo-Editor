import { describe, expect, it } from 'vitest';

import { thingUnderClick } from './thingUnderClick';

interface DrawnPhoto { readonly width: number; readonly height: number; readonly data: Uint8Array }

function makeCanvas(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number]): DrawnPhoto {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 4) {
    const [r, g, b] = fill(x, y);
    data[p] = Math.max(0, Math.min(255, Math.round(r)));
    data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
    data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
    data[p + 3] = 255;
  }
  return { width, height, data };
}

/** Share of cells in `[x0..x1, y0..y1]` (0..1) that are set in `seed`. */
function cover(seed: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number): number {
  let on = 0, total = 0;
  for (let y = Math.floor(y0 * h); y <= Math.floor(y1 * h); y += 1) for (let x = Math.floor(x0 * w); x <= Math.floor(x1 * w); x += 1) {
    total += 1;
    if (seed[y * w + x]! > 0) on += 1;
  }
  return on / Math.max(1, total);
}

describe('thingUnderClick', () => {
  it('takes a mug with its rim and coffee, opens the handle hole, and drops its shaded wood cast shadow', () => {
    const photo = makeCanvas(136, 90, (x, y) => {
      const u = x / 136, v = y / 90;
      // Sunlit wooden table with strong working-size high-frequency grain.
      const grain = 1 + 0.16 * Math.sin(y * 2.3 + Math.sin(x * 0.2) * 3) + 0.08 * Math.sin(x * 1.9 + y * 3.1);
      let r = 185 * grain, g = 148 * grain, b = 104 * grain;
      // Cast shadow hanging off the mug's bottom-right foot: same wood hue & grain, darker, softly fading at far edge.
      const sd = Math.hypot((u - 0.63) / 0.18, (v - 0.78) / 0.12);
      if (v > 0.67 && sd < 1.15) {
        const shade = sd < 0.72 ? 0.36 : 0.36 + (sd - 0.72) / 0.43 * 0.64;
        r *= shade; g *= shade; b *= shade;
      }
      // Handle ring on the right: sunlit wood shows through the inner hole.
      const hd = Math.hypot((u - 0.61) / 0.12, (v - 0.53) / 0.15);
      if (u >= 0.60 && hd <= 1 && hd >= 0.72) return [72, 76, 46];
      // Olive ceramic mug body with a bright sunlit front rim band (7 cells wide) and dark contact foot rim.
      if (u >= 0.36 && u <= 0.61 && v >= 0.36 && v <= 0.69) {
        if (v <= 0.405) return [232, 228, 214];
        return v >= 0.675 ? [24, 26, 16] : [68, 74, 44];
      }
      // Dark coffee oval inside the top rim, matching the dark glaze tone so only the wide rim separates them.
      const rd = Math.hypot((u - 0.485) / 0.125, (v - 0.34) / 0.085);
      if (rd <= 1) return rd >= 0.85 ? [232, 228, 214] : [58, 62, 38];
      return [r, g, b];
    });
    const found = thingUnderClick(photo, 0.48, 0.54);
    expect(found).not.toBeNull();
    const { seed, width: w, height: h } = found!;
    expect(cover(seed, w, h, 0.40, 0.44, 0.56, 0.64)).toBeGreaterThan(0.95); // mug body
    expect(cover(seed, w, h, 0.43, 0.29, 0.53, 0.34)).toBeGreaterThan(0.85); // dark coffee inside bright rim
    expect(cover(seed, w, h, 0.62, 0.49, 0.68, 0.57)).toBeLessThan(0.1); // wood seen through handle stays open
    expect(cover(seed, w, h, 0.58, 0.74, 0.72, 0.84)).toBeLessThan(0.1); // cast shadow on wood table dropped
  });

  it('bridges a bright collar band at the heel of a shoe', () => {
    const photo = makeCanvas(112, 72, (x, y) => {
      let r = 176, g = 148, b = 122;
      const u = x / 112, v = y / 72;
      const inSole = u >= 0.19 && u <= 0.81 && v >= 0.71 && v <= 0.81;
      const inUpper = u >= 0.24 && u <= 0.80 && v >= 0.46 && v <= 0.71 && (u < 0.58 || v >= 0.46 + (u - 0.58) * 1.05);
      const inHeelTab = u >= 0.20 && u <= 0.28 && v >= 0.41 && v <= 0.57;
      const inBrightCollar = u >= 0.19 && u <= 0.29 && v >= 0.57 && v <= 0.71;
      if (inSole) { r = 138; g = 166; b = 196; }
      else if (inBrightCollar) { r = 248; g = 248; b = 250; }
      else if (inHeelTab || inUpper) { r = 216; g = 220; b = 228; }
      return [r, g, b];
    });
    const found = thingUnderClick(photo, 0.52, 0.62);
    expect(found).not.toBeNull();
    const { seed, width: w, height: h } = found!;
    expect(cover(seed, w, h, 0.30, 0.58, 0.70, 0.78)).toBeGreaterThan(0.95); // shoe body and sole
    expect(cover(seed, w, h, 0.21, 0.58, 0.27, 0.69)).toBeGreaterThan(0.85); // bright heel collar included
  });

  it('keeps white and kraft bottle labels filled even when they match the backdrop', () => {
    const cases: readonly (readonly [string, readonly [number, number, number], readonly [number, number, number]])[] = [
      ['white on white studio', [242, 242, 240], [245, 245, 243]],
      ['kraft on wood table', [172, 142, 104], [172, 142, 104]],
      ['white on mid-gray', [132, 130, 126], [248, 248, 246]],
    ];
    for (const [, bg, label] of cases) {
      const photo = makeCanvas(76, 52, (x, y) => {
        const u = x / 76, v = y / 52;
        const inNeck = u >= 0.45 && u <= 0.55 && v >= 0.14 && v <= 0.29;
        const inBody = u >= 0.38 && u <= 0.62 && v >= 0.29 && v <= 0.86;
        if (!inNeck && !inBody) return bg;
        return u >= 0.43 && u <= 0.57 && v >= 0.44 && v <= 0.68 ? label : [28, 54, 36];
      });
      const found = thingUnderClick(photo, 0.41, 0.35);
      expect(found).not.toBeNull();
      const { seed, width: w, height: h, holes } = found!;
      expect(cover(seed, w, h, 0.40, 0.32, 0.60, 0.84)).toBeGreaterThan(0.95);
      expect(cover(seed, w, h, 0.45, 0.46, 0.55, 0.66)).toBe(1);
      expect(holes).toBeNull();
    }
  });

  it('opens a narrow handle hole (6 cells wide on the grid)', () => {
    const photo = makeCanvas(116, 78, (x, y) => {
      if (x >= 28 && x <= 68 && y >= 14 && y <= 66) return [60, 72, 42];
      if (x >= 69 && x <= 82 && y >= 20 && y <= 60) {
        if (x >= 69 && x <= 74 && y >= 26 && y <= 54) return [180, 150, 110];
        return [60, 72, 42];
      }
      return [180, 150, 110];
    });
    const found = thingUnderClick(photo, 0.41, 0.52);
    expect(found).not.toBeNull();
    expect(found!.holes).not.toBeNull();
    expect(cover(found!.seed, found!.width, found!.height, 70 / 116, 29 / 78, 73 / 116, 51 / 78)).toBeLessThan(0.1);
  });

  it('drops a cast shadow off a dark steel bottle without biting into its sharp lower side wall', () => {
    const photo = makeCanvas(76, 108, (x, y) => {
      const u = x / 76, v = y / 108;
      // White studio backdrop with a soft cast shadow extending right from the bottle foot.
      let r = 242, g = 242, b = 240;
      const sd = Math.hypot((u - 0.72) / 0.18, (v - 0.79) / 0.08);
      if (u >= 0.58 && v >= 0.72 && v <= 0.86 && sd < 1.15) {
        const shade = sd < 0.7 ? 0.38 : 0.38 + (sd - 0.7) / 0.45 * 0.62;
        r *= shade; g *= shade; b *= shade;
      }
      // Smooth cylindrical stainless steel bottle: bright left highlight curving smoothly to a dark neutral right wall.
      if (u >= 0.34 && u <= 0.60 && v >= 0.22 && v <= 0.84) {
        const t = (u - 0.34) / 0.26;
        const tone = 160 - t * 92;
        return [tone, tone, tone - 2];
      }
      return [r, g, b];
    });
    const found = thingUnderClick(photo, 0.44, 0.50);
    expect(found).not.toBeNull();
    const { seed, width: w, height: h } = found!;
    expect(cover(seed, w, h, 0.52, 0.58, 0.58, 0.80)).toBeGreaterThan(0.95); // sharp dark lower-right bottle wall kept whole
    expect(cover(seed, w, h, 0.68, 0.75, 0.84, 0.83)).toBeLessThan(0.1); // soft cast shadow dropped
  });
});
