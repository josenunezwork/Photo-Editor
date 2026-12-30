import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { endsOf, harmsOf } from './toneHarm';

const WIDE = 256, HIGH = 128;
type Rgb = readonly [number, number, number];

function picture(color: (x: number, y: number) => Rgb): Pixels {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  for (let p = 0; p < WIDE * HIGH; p += 1) data.set([...color(p % WIDE, Math.floor(p / WIDE)), 255], p * 4);
  return { width: WIDE, height: HIGH, data };
}
/** A soft gray slope from 10 to 200. */
const slope = (x: number, y: number): number => 10 + Math.round((x + y) % 256 * 190 / 255);
const toned = (tone: (value: number) => number): Pixels => picture((x, y) => { const value = tone(slope(x, y)); return [value, value, value]; });
const photo = toned((value) => value);
const steps = (size: number) => (value: number): number => Math.floor(value / size) * size + size / 2;
const kinds = (before: Pixels, after: Pixels): string[] => harmsOf(before, after).map(({ kind }) => kind);

/** The check this replaces: at least three of 14 wide bins of linear light are newly empty. */
function oldBanding(before: Pixels, after: Pixels): boolean {
  const empty = ({ data }: Pixels): number => {
    const bins = new Set<number>();
    for (let at = 0; at < data.length; at += 4) bins.add(Math.min(15, Math.floor(srgbToLinearChannel(data[at]! / 255) * 16)));
    return Array.from({ length: 14 }, (_, n) => n + 1).filter((bin) => !bins.has(bin)).length;
  };
  return empty(after) - empty(before) >= 3;
}

describe('harmsOf', () => {
  it('tells of light that is cut off after three stops more, and does not call that steps', () => {
    const bright = toned((value) => 255 * linearToSrgbChannel(Math.min(1, srgbToLinearChannel(value / 255) * 8)));
    expect(kinds(photo, bright)).toEqual(['light']);
  });

  it('finds steps the old check missed, and is quiet about a darker photo, where the old one cried out', () => {
    expect(kinds(photo, toned(steps(32)))).toEqual(['bands']);
    expect(kinds(photo, toned(steps(8)))).toEqual(['bands']);
    expect(oldBanding(photo, toned(steps(8)))).toBe(false);
    const dark = toned((value) => value / 2);
    expect(oldBanding(photo, dark)).toBe(true);
    expect(kinds(photo, dark)).toEqual([]);
  });

  it('leaves good work alone: nothing done, a little more light and contrast, a new plain ground with words on it', () => {
    const was = photo.data.slice();
    expect(harmsOf(photo, photo)).toEqual([]);
    expect(harmsOf(photo, toned((value) => value * 1.2 + 4))).toEqual([]);
    expect(harmsOf(photo, picture((x) => (x % 40 < 4 ? [30, 30, 30] : [128, 128, 128])))).toEqual([]);
    expect(photo.data).toEqual(was);
  });

  it('tells of a cast that came, and not of one that went', () => {
    const tinted = (by: number): Pixels => picture((x, y) => { const value = slope(x, y); return [value * (1 + by), value, value * (1 - by)]; });
    expect(kinds(photo, tinted(0.1))).toEqual(['cast']);
    expect(harmsOf(tinted(0.04), photo)).toEqual([]);
  });

  it('gives the room there is, past a few glints: up to there nothing is cut off', () => {
    const glints = (by: number): Pixels => picture((x, y) => { const value = (y * WIDE + x) % 500 === 0 ? 255 : slope(x, y) * by; return [value, value, value]; });
    const [dark, light] = endsOf(glints(1))!;
    expect(Math.abs(dark - 10)).toBeLessThanOrEqual(2);
    expect(Math.abs(light - 200)).toBeLessThanOrEqual(2);
    expect(harmsOf(glints(1), glints(250 / light))).toEqual([]);
    expect(kinds(glints(1), glints(1.6))).toEqual(['light']);
  });
});
