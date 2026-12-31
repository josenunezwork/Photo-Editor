import { describe, expect, it } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { isFrom, outsideFacts, placeFacts, signFacts, Told, Ways } from './facts';

const painted = (width: number, height: number, color: (x: number, y: number) => readonly [number, number, number]): Pixels => {
  const out = blank(width, height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out.data.set([...color(x, y), 255], (y * width + x) * 4);
  return out;
};
const all = { left: 0, top: 0, right: 200, bottom: 200 };

describe('the free facts', () => {
  it('names both colors of an edge and how soft it is, and an even place as even', () => {
    const soft = painted(200, 200, (x) => { const by = Math.min(1, Math.max(0, (x - 96) / 8)); return [240 - 200 * by, 240 - 200 * by, 240 - 200 * by]; });
    const words = placeFacts(soft, all);
    expect(words).toMatch(/#282828 meets #f0f0f0|#f0f0f0 meets #282828/u);
    expect(Number(/about (\d+) px/u.exec(words)?.[1])).toBeGreaterThan(4);
    expect(placeFacts(painted(200, 200, () => [200, 190, 180]), all)).toBe('Measured there: #c8beb4, nearly even, grain 0.0 of 255.');
    expect(placeFacts(painted(1000, 200, () => [200, 190, 180]), { ...all, right: 1000 })).toBe('');
  });
  it('names a new hard edge on even ground once, and none where a new color ends at the rim of its thing', () => {
    const isIn = (x: number, y: number): boolean => x >= 60 && x < 140 && y >= 60 && y < 140, even = painted(200, 200, () => [200, 200, 200]), patched = painted(200, 200, (x, y) => (isIn(x, y) ? [120, 30, 40] : [200, 200, 200])), told = new Told();
    expect(signFacts('result', even, patched, told)).toContain('a hard edge that was not there before');
    expect(signFacts('result', even, patched, told)).toBe('');
    expect(signFacts('result', painted(200, 200, (x, y) => (isIn(x, y) ? [235, 230, 215] : [200, 200, 200])), patched)).toBe('');
  });
  it('tells of a small change far from the work, and of nothing where the work is one place', () => {
    const was = painted(600, 600, () => [200, 200, 200]), at = (x: number, y: number, left: number, top: number, size: number): boolean => x >= left && x < left + size && y >= top && y < top + size;
    const work = painted(600, 600, (x, y) => (at(x, y, 60, 60, 200) ? [90, 40, 40] : [200, 200, 200])), slip = painted(600, 600, (x, y) => (at(x, y, 60, 60, 200) ? [90, 40, 40] : at(x, y, 500, 500, 24) ? [20, 20, 20] : [200, 200, 200]));
    expect(outsideFacts('result', 'a.jpg', was, work)).toBe('');
    expect(outsideFacts('result', 'a.jpg', was, slip)).toMatch(/^Beside the place that was worked on, result differs from a\.jpg in a small place far from it: \[4\d\d, 4\d\d, /u);
  });
  it('knows the photo that a cut-out is from', () => {
    const photo = painted(100, 100, (x, y) => [x * 2, y * 2, 90]), box = { left: 20, top: 10, right: 60, bottom: 50 }, own = painted(40, 40, (x, y) => [(x + 20) * 2, (y + 10) * 2, 90]);
    expect(isFrom(photo, { box, pixels: own })).toBe(true);
    expect(isFrom(photo, { box, pixels: painted(40, 40, () => [10, 200, 10]) })).toBe(false);
  });
  it('names another way once, when the same command did not mend a place twice', () => {
    const ways = new Ways(), box = { left: 10, top: 10, right: 60, bottom: 60 }, clear = "keep('result', clear(photo, box))";
    expect(ways.again('result', box, [clear])).toBe('');
    expect(ways.again('result', box, [clear, clear])).toBe('');
    expect(ways.again('result', box, [clear, clear])).toBe('');
    expect(ways.again('result', { ...box, right: 70 }, [clear, clear, clear])).toContain('from the ring round the place');
    expect(ways.again('result', box, [clear, clear, clear, clear])).toBe('');
    expect(new Ways().again('result', box, [clear, clear, clear])).toBe('');
    const three = new Ways();
    // Three photos are three pictures, however alike the place.
    expect(['result-mug', 'result-cup', 'result-jar'].map((name, n) => three.again(name, box, Array.from({ length: n + 1 }, () => clear)))).toEqual(['', '', '']);
  });
});
