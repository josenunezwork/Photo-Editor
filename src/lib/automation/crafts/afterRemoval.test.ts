import { describe, expect, it } from 'vitest';

import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { changedIn, signsOf } from '@/lib/automation/askLook/signs';

import { harmsIn, rowIn } from './afterRemoval';

const WIDE = 200, HIGH = 160;
type Paint = (x: number, y: number) => readonly [number, number, number];

function picture(paint: Paint, sigma = 0, start = 7): Pixels {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  let seed = start;
  const any = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed + 0.5) / 2147483648; };
  for (let p = 0; p < WIDE * HIGH; p += 1) {
    const noise = sigma ? sigma * Math.sqrt(-2 * Math.log(any())) * Math.cos(2 * Math.PI * any()) : 0, [r, g, b] = paint(p % WIDE, Math.floor(p / WIDE));
    data.set([r + noise, g + noise, b + noise, 255], p * 4);
  }
  return { width: WIDE, height: HIGH, data };
}
const gray = (value: number): readonly [number, number, number] => [value, value, value];
const isTag = (x: number, y: number): boolean => x >= 60 && x < 140 && y >= 50 && y < 110;
const door: Paint = () => gray(150);
/** A door with a dark rail across it, behind the tag. */
const railed: Paint = (_, y) => gray(y >= 78 && y < 82 ? 90 : 150);
const tagged = (ground: Paint): Paint => (x, y) => (isTag(x, y) ? gray(235) : ground(x, y));
const harms = (before: Pixels, after: Pixels, laid: readonly Box[] = []): ReturnType<typeof harmsIn> => harmsIn(before, after, changedIn(before, after), laid);
/** The four signs there were before this one. */
const today = (before: Pixels, after: Pixels): string[] => signsOf(before, after).map(({ kind }) => kind as string).filter((kind) => ['edge', 'rest', 'rim', 'strip'].includes(kind));

describe('harmsIn', () => {
  it('finds letters invented where a tag was taken away, but not those our program laid there', () => {
    const before = picture(tagged(door)), after = picture((x, y) => {
      const u = (x - 66) % 14, v = y - 70, isLetter = x >= 66 && x < 122 && u < 8 && v >= 0 && v < 12 && (u < 3 || u >= 5 || v >= 9);
      return gray(isLetter ? 40 : 150);
    });
    const found = harms(before, after);
    expect(today(before, after)).toEqual([]);
    expect(found.map(({ kind }) => kind)).toEqual(['letters']);
    expect(found[0]!.box.left).toBeGreaterThan(60);
    expect(found[0]!.box.left).toBeLessThanOrEqual(66);
    expect(found[0]!.box.right).toBeGreaterThanOrEqual(116);
    expect(harms(before, after, [{ left: 66, top: 70, right: 116, bottom: 82 }])).toEqual([]);
  });

  it('finds the rail that was painted over together with the tag', () => {
    const before = picture(tagged(railed)), after = picture((x, y) => (isTag(x, y) ? gray(150) : railed(x, y)));
    expect(today(before, after)).toEqual([]);
    expect([...new Set(harms(before, after).map(({ kind }) => kind))]).toEqual(['line']);
  });

  it('finds print that only became paler', () => {
    const print = (color: readonly [number, number, number]): Pixels => picture((x, y) => (x >= 80 && x < 140 && (x - 80) % 10 < 3 && y >= 60 && y < 80 ? color : gray(200)));
    const before = print([200, 40, 40]), after = print([200, 120, 120]);
    expect(today(before, after)).toEqual([]);
    expect([...new Set(harms(before, after).map(({ kind }) => kind))]).toEqual(['ink']);
  });

  it('says nothing of a clean removal in a grainy photo, nor of a photo that stayed', () => {
    const before = picture(tagged(railed), 3), fresh = picture(railed, 3, 99), after: Pixels = { ...before, data: before.data.slice() };
    for (let y = 50; y < 110; y += 1) after.data.set(fresh.data.subarray((y * WIDE + 60) * 4, (y * WIDE + 140) * 4), (y * WIDE + 60) * 4);
    expect(harms(before, after)).toEqual([]);
    expect(harms(before, before)).toEqual([]);
  });

  it('takes a row for lettering only when chance does not make such rows', () => {
    const stroke = (left: number, top: number): Box => ({ left, top, right: left + 8, bottom: top + 12 });
    const vent = Array.from({ length: 100 }, (_, n) => stroke(n % 10 * 14, Math.floor(n / 10) * 40));
    const alone = Array.from({ length: 20 }, (_, n) => stroke(n * 40, 100 + n * 30)), word = [0, 1, 2, 3].map((n) => stroke(300 + n * 14, 20));
    expect(rowIn(vent, 3)).toBeNull();
    expect(rowIn([...alone, ...word], 3)).toEqual({ left: 300, top: 20, right: 350, bottom: 32 });
  });
});
