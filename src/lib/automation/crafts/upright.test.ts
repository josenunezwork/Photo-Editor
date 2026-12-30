import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { leanOf, upright, type Lean } from './upright';

const GROOVES = [-180, -90, 0, 90, 180];
/** The outer edges of the cabinet lean by 4 degrees, one to each side. */
const NARROWS = Math.tan(4 * Math.PI / 180) / 180;

/** A cabinet with dark grooves between its doors, as a camera sees it that was tipped (`narrows`) and turned (`roll`). */
function cabinet(roll: number, narrows: number, by = 1): Pixels {
  const width = 600 * by, height = 400 * by, data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) {
    const u = (p % width + 0.5) / by - 300, v = (Math.floor(p / width) + 0.5) / by - 200, w = 1 + narrows * v, x = (u - roll * v) / w, y = (roll * u + v) / w;
    const far = Math.min(...GROOVES.map((at) => Math.abs(x - at))), value = Math.abs(x) < 182 && Math.abs(y) < 150 ? 30 + 130 * Math.min(1, Math.max(0, far - 1.5)) : 205;
    data.set([value, value, value, 255], p * 4);
  }
  return { width, height, data };
}

/** Where the middle of each groove lies in a row. */
function groovesAt({ data, width }: Pixels, row: number): number[] {
  const out: number[] = [];
  let all = 0, sum = 0;
  for (let x = 0; x < width; x += 1) {
    const at = (row * width + x) * 4, dark = data[at + 3] === 255 ? Math.max(0, 100 - data[at]!) : 0;
    if (dark) { all += dark; sum += dark * (x + 0.5); } else if (all) { out.push(sum / all); all = 0; sum = 0; }
  }
  return out;
}
/** Degrees by which the worst groove leans, measured on the pixels and not taken from the module. */
function worstLean(picture: Pixels): number {
  const top = Math.round(picture.height * 0.3), bottom = Math.round(picture.height * 0.7), one = groovesAt(picture, top), other = groovesAt(picture, bottom);
  expect(one).toHaveLength(GROOVES.length);
  expect(other).toHaveLength(GROOVES.length);
  return Math.max(...one.map((x, n) => Math.abs(Math.atan2(other[n]! - x, bottom - top)))) * 180 / Math.PI;
}
function found(lean: ReturnType<typeof leanOf>): Lean {
  if (lean === null || lean === 'upright') throw new Error(`Expected a lean, not ${String(lean)}.`);
  return lean;
}
const slopeAt = ({ narrows, roll }: Lean, x: number): number => Math.atan(roll + narrows * x) * 180 / Math.PI;

describe('upright', () => {
  it('makes doors plumb that lean to both sides, which no turn can, and leaves no blank corner', () => {
    const photo = cabinet(0, NARROWS), lean = found(leanOf(photo)), made = upright(photo, lean)!;
    expect(worstLean(photo)).toBeGreaterThan(3.5);
    expect(Math.abs(slopeAt(lean, 180) - 4)).toBeLessThan(0.5);
    expect(Math.abs(slopeAt(lean, -180) + 4)).toBeLessThan(0.5);
    expect(worstLean(made)).toBeLessThan(0.5);
    expect(made.data.every((value, at) => at % 4 !== 3 || value === 255)).toBe(true);
    expect(Math.abs(made.width / made.height - 1.5)).toBeLessThan(0.01);
    expect(made.width).toBeGreaterThan(600 * 0.85);
  });

  it('keeps all of the photo when asked, clear where nothing was', () => {
    const photo = cabinet(0, NARROWS), made = upright(photo, found(leanOf(photo)), true)!, alpha = (x: number, y: number): number => made.data[(y * made.width + x) * 4 + 3]!;
    expect(made.width).toBeGreaterThan(600);
    expect(alpha(0, made.height - 1)).toBe(0);
    expect(alpha(made.width - 1, made.height - 1)).toBe(0);
    expect(alpha(made.width >> 1, made.height >> 1)).toBe(255);
    expect(worstLean(made)).toBeLessThan(0.5);
  });

  it('says of a photo that stands already that it does, and touches nothing', () => {
    const photo = cabinet(0, 0), was = photo.data.slice();
    expect(leanOf(photo)).toBe('upright');
    expect(photo.data).toEqual(was);
  });

  it('answers in pixels of the photo, however large it is and whatever part is named', () => {
    const large = found(leanOf(cabinet(0.03, NARROWS, 2))), named = found(leanOf(cabinet(0.03, NARROWS), { left: 90, top: 10, right: 560, bottom: 380 }));
    for (const x of [-180, 0, 180]) {
      const right = Math.atan(0.03 + NARROWS * x) * 180 / Math.PI;
      expect(Math.abs(slopeAt(large, x * 2) - right)).toBeLessThan(0.5);
      expect(Math.abs(slopeAt(named, x) - right)).toBeLessThan(0.5);
    }
  });

  it('refuses an empty photo, too small a place, and lines that do not run to one point', () => {
    const plain: Pixels = { width: 500, height: 360, data: new Uint8ClampedArray(500 * 360 * 4).fill(255) }, wild: Pixels = { ...plain, data: plain.data.slice() };
    for (let y = 0; y < 360; y += 1) [-0.12, 0.19, 0.06, -0.23, 0.23, -0.07, 0.09].forEach((slope, n) => {
      const x = Math.round(55 + 65 * n + slope * (y - 180));
      for (let u = x - 2; u <= x + 2; u += 1) wild.data.set([25, 25, 25, 255], (y * 500 + u) * 4);
    });
    expect(leanOf(plain)).toBeNull();
    expect(leanOf(wild)).toBeNull();
    expect(leanOf(cabinet(0, NARROWS), { left: 280, top: 180, right: 310, bottom: 210 })).toBeNull();
  });
});
