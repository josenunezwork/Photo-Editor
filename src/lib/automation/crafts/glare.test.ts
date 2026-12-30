import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

import { withoutGlare } from './glare';

type Rgb = readonly [number, number, number];
const linear = (r: number, g: number, b: number): Rgb => [SRGB8_TO_LINEAR[r]!, SRGB8_TO_LINEAR[g]!, SRGB8_TO_LINEAR[b]!];
const mixed = (one: Rgb, other: Rgb, t: number): Rgb => [one[0] * (1 - t) + other[0] * t, one[1] * (1 - t) + other[1] * t, one[2] * (1 - t) + other[2] * t];
const WHITE: Rgb = [1, 1, 1];

/** The thing with some grain, once as it is and once under a white veil. */
function photos(width: number, height: number, color: (x: number, y: number) => Rgb, veil: (x: number, y: number) => number = () => 0): { real: Pixels; shiny: Pixels } {
  const real = { width, height, data: new Uint8ClampedArray(width * height * 4) }, shiny = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  let seed = 7;
  for (let p = 0; p < width * height; p += 1) {
    const x = p % width, y = (p - x) / width, own = color(x, y), lit = mixed(own, WHITE, veil(x, y));
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const grain = (seed / 2 ** 32 - 0.5) * 1.5;
    for (let c = 0; c < 3; c += 1) { real.data[p * 4 + c] = encodeLinear(own[c]!) + grain; shiny.data[p * 4 + c] = encodeLinear(lit[c]!) + grain; }
    real.data[p * 4 + 3] = 255; shiny.data[p * 4 + 3] = 255;
  }
  return { real, shiny };
}
const lamp = (cx: number, cy: number, core: number, fade: number) => (x: number, y: number): number => Math.exp(-(Math.max(0, Math.hypot(x - cx, y - cy) - core) ** 2) / (2 * fade ** 2));
const mug = (x: number): Rgb => { const [r, g, b] = linear(196, 62, 38), shade = 0.85 + x / 700; return [r * shade, g * shade, b * shade]; };

function lab(data: Pixels['data'], p: number): Rgb {
  const [r, g, b] = linear(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!), f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** Mean ΔE over the pixels that `is` says yes to. */
function off(one: Pixels, other: Pixels, is: (x: number, y: number) => boolean): number {
  let sum = 0, n = 0;
  for (let p = 0; p < one.width * one.height; p += 1) { const x = p % one.width; if (!is(x, (p - x) / one.width)) continue; const a = lab(one.data, p), b = lab(other.data, p); sum += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); n += 1; }
  return sum / n;
}

describe('withoutGlare', () => {
  it('gives the color back under a burned-out shine, where darkening only gives gray', () => {
    const veil = lamp(104, 70, 6, 8), { real, shiny } = photos(200, 150, mug, veil), { guessed, photo, places, why } = withoutGlare(shiny, { left: 80, top: 46, right: 128, bottom: 94 });
    const darkened: Pixels = { ...shiny, data: shiny.data.slice() }, isLit = (x: number, y: number): boolean => veil(x, y) > 0.05;
    for (let p = 0; p < 200 * 150; p += 1) {
      const light = ({ data }: Pixels): number => { const [r, g, b] = linear(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }, by = light(real) / light(shiny);
      for (let c = 0; c < 3; c += 1) darkened.data[p * 4 + c] = encodeLinear(SRGB8_TO_LINEAR[shiny.data[p * 4 + c]!]! * by);
    }
    expect(why).toBeNull();
    expect(places).toHaveLength(1);
    expect(guessed).toBeGreaterThan(0);
    expect(off(photo, real, isLit)).toBeLessThan(off(shiny, real, isLit) * 0.4);
    expect(off(photo, real, isLit)).toBeLessThan(off(darkened, real, isLit) * 0.5);
  });

  it('leaves white paint, white lettering, a white ground and a plain thing as they are', () => {
    const paint = linear(250, 250, 250), ground = linear(248, 248, 247);
    const printed = photos(200, 150, (x, y) => (Math.hypot(x - 150, y - 45) < 14 || (x >= 30 && x < 90 && y >= 30 && y < 60) || (y >= 95 && y < 120 && x >= 30 && x < 170 && x % 9 < 2) ? paint : mug(x))).real;
    const onWhite = photos(200, 150, (x, y) => (Math.hypot(x - 100, y - 75) < 40 ? mug(x) : ground)).real, plain = photos(200, 150, mug).real;
    for (const photo of [printed, onWhite, plain]) { const made = withoutGlare(photo); expect(made.photo).toBe(photo); expect(made.why).not.toBeNull(); }
    expect(withoutGlare(printed).why).toContain('sharp edge');
  });

  it('leaves a soft pale print: it is not the color of the label under white light', () => {
    const label = linear(44, 86, 168), pale = linear(250, 230, 150), glow = lamp(100, 75, 0, 14), { real } = photos(200, 150, (x, y) => mixed(label, pale, glow(x, y))), made = withoutGlare(real);
    expect(made.photo).toBe(real);
    expect(made.why).toContain('printed');
  });

  it('brings back lettering one pixel wide on a photo larger than what is measured', () => {
    const label = linear(44, 86, 168), ink = linear(18, 20, 34), glow = lamp(700, 150, 0, 40), veil = (x: number, y: number): number => 0.5 * glow(x, y);
    const isInk = (x: number, y: number): boolean => x >= 560 && x < 840 && y >= 70 && y < 230 && (x % 15 === 0 || y % 12 === 0), { real, shiny } = photos(1400, 300, (x, y) => (isInk(x, y) ? ink : label), veil), { photo } = withoutGlare(shiny);
    const light = ({ data }: Pixels): number => { let sum = 0, n = 0; for (let p = 0; p < 1400 * 300; p += 1) { const x = p % 1400, y = (p - x) / 1400; if (isInk(x, y) && veil(x, y) > 0.3) { sum += SRGB8_TO_LINEAR[data[p * 4 + 1]!]!; n += 1; } } return sum / n; };
    expect(light(shiny)).toBeGreaterThan(light(real) + 0.15);
    expect(light(photo)).toBeLessThan(light(real) + 0.04);
    expect(off(photo, real, (x, y) => veil(x, y) > 0.1 && !isInk(x, y))).toBeLessThan(6);
  });

  it('takes off only the shine that was named', () => {
    const one = lamp(60, 75, 4, 5), other = lamp(130, 75, 4, 5), { real, shiny } = photos(300, 150, mug, (x, y) => Math.max(one(x, y), other(x, y))), { photo, places } = withoutGlare(shiny, { left: 30, top: 45, right: 90, bottom: 105 });
    const isFirst = (x: number, y: number): boolean => one(x, y) > 0.05;
    expect(places).toHaveLength(1);
    expect(off(photo, real, isFirst)).toBeLessThan(off(shiny, real, isFirst) * 0.4);
    expect(off(photo, shiny, (x) => x >= 100)).toBe(0);
  });
});
