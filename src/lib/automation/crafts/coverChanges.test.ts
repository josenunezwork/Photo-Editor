import { describe, expect, it } from 'vitest';

import { blank, whole } from '@/lib/automation/askChain/picture';
import { places, roomy } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { changedIn, closeEdge } from '@/lib/automation/askLook/signs';

import { coverChanges, type Cover, type CoverHow } from './coverChanges';

const WIDTH = 2400, HEIGHT = 1600;
const at = (left: number, top: number, wide = 18, high = wide): Box => ({ left, top, right: left + wide, bottom: top + high });
function painted(parts: readonly (readonly [Box, number])[] = []): Pixels {
  const out = blank(WIDTH, HEIGHT);
  out.data.fill(200);
  for (let p = 3; p < out.data.length; p += 4) out.data[p] = 255;
  for (const [{ bottom, left, right, top }, value] of parts) for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) out.data.fill(value, (y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3);
  return out;
}
const before = painted();
const cover = (after: Pixels, how: Partial<CoverHow> = {}): Cover => coverChanges(before, after, changedIn(before, after), { most: 6, whole: closeEdge(after), ...how });
const holds = (one: Box, other: Box): boolean => one.left <= other.left && one.top <= other.top && one.right >= other.right && one.bottom >= other.bottom;
const isShown = (views: readonly Box[], box: Box): boolean => views.some((view) => holds(view, box));

describe('coverChanges', () => {
  it('shows two specks beside four larger edits, which the four largest places of today leave out', () => {
    const edits = [at(100, 100, 300, 240), at(1000, 100, 300, 240), at(1900, 100, 300, 240), at(100, 1100, 300, 240)], specks = [at(2370, 1570), at(1200, 900)];
    const after = painted([...edits, ...specks].map((box) => [box, 120] as const));
    const today = places(changedIn(before, after), WIDTH, 4).map((box) => roomy(box, after, 0.4)), { left, windows } = cover(after);
    expect(specks.some((box) => isShown(today, box))).toBe(false);
    expect([...edits, ...specks].every((box) => isShown(windows, box))).toBe(true);
    expect(windows).toHaveLength(6);
    expect(left).toEqual([]);
  });

  it('follows a large edit along its rim, one to one and the hardest end first, and still shows both specks', () => {
    const hard = at(1388, 600, 20, 100), specks = [at(2200, 100), at(2370, 1570)];
    const { left, windows } = cover(painted([[at(208, 208, 1200, 896), 210], [hard, 50], [specks[0]!, 120], [specks[1]!, 120]]));
    expect(holds(windows[0]!, hard)).toBe(true);
    expect(specks.every((box) => isShown(windows, box))).toBe(true);
    expect(windows).toHaveLength(6);
    expect(windows.every((box) => box.right - box.left <= 480 && box.bottom - box.top <= 480)).toBe(true);
    expect(left).toEqual([]);
  });

  it('puts near places into one window when there are too many, and names what is left', () => {
    const specks = [at(100, 100), at(300, 100), at(1000, 100), at(1000, 300), at(2000, 100), at(100, 1200), at(1000, 1200), at(2000, 1200)], after = painted(specks.map((box) => [box, 120] as const));
    const { left, windows } = cover(after), few = cover(after, { most: 4 });
    expect(windows).toHaveLength(6);
    expect(specks.every((box) => isShown(windows, box))).toBe(true);
    expect(left).toEqual([]);
    expect(few.windows).toHaveLength(4);
    expect(few.left).toHaveLength(2);
    expect(specks.every((box) => isShown([...few.windows, ...few.left], box))).toBe(true);
  });

  it('counts a place as seen only where it is large enough to be seen', () => {
    const after = painted([[at(100, 100), 120]]);
    expect(cover(after, { shown: [at(0, 0, 400)] }).windows).toEqual([]);
    expect(cover(after, { shown: [whole(after)] }).windows).toHaveLength(1);
  });

  it('asks for no look at a picture that was only saved again', () => {
    const after = painted();
    for (let p = 0; p < after.data.length; p += 4) after.data[p] = 200 + p / 4 % 3;
    expect(cover(after)).toEqual({ windows: [], left: [] });
  });
});
