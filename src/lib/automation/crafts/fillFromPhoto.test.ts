import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { fillFromPhoto } from './fillFromPhoto';

const EDGE = 120, FROM = 48, TO = 72;

function painted(value: (x: number, y: number, chance: number) => number): Pixels {
  const data = new Uint8ClampedArray(EDGE * EDGE * 4);
  let seed = 7;
  for (let p = 0; p < EDGE * EDGE; p += 1) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const light = value(p % EDGE, Math.floor(p / EDGE), seed / 2 ** 32 * 2 - 1);
    data.set([light, light, light, 255], p * 4);
  }
  return { width: EDGE, height: EDGE, data };
}
/** A weave of eight pixels under light that comes from the right, with a little grain. */
const weave = (): Pixels => painted((x, y, chance) => 100 + 0.2 * x + ((x >> 2) + (y >> 2) & 1 ? 20 : -20) + 2 * chance);

const isBadge = (p: number): boolean => { const x = p % EDGE, y = Math.floor(p / EDGE); return x >= FROM && x < TO && y >= FROM && y < TO; };
const hole = Uint8Array.from({ length: EDGE * EDGE }, (_, p) => (isBadge(p) ? 1 : 0));
const inBadge = [...hole.keys()].filter(isBadge);
function withBadge(clean: Pixels): Pixels {
  const data = clean.data.slice();
  for (const p of inBadge) data.set([220, 30, 40, 255], p * 4);
  return { ...clean, data };
}
function filled(photo: Pixels, keep?: Uint8Array): Pixels {
  const made = fillFromPhoto(photo, hole, keep);
  if (!made.ok) throw new Error(made.say);
  return made.picture;
}
const offBy = (made: (p: number, c: number) => number, truth: Pixels): number => inBadge.reduce((sum, p) => sum + [0, 1, 2].reduce((all, c) => all + Math.abs(made(p, c) - truth.data[p * 4 + c]!), 0), 0) / inBadge.length / 3;

describe('fillFromPhoto', () => {
  it('goes on with a pattern and its light, where one even color does not', () => {
    const truth = weave(), { data } = filled(withBadge(truth)), mean = inBadge.reduce((sum, p) => sum + truth.data[p * 4]!, 0) / inBadge.length;
    expect(offBy(() => mean, truth)).toBeGreaterThan(15);
    expect(offBy((p, c) => data[p * 4 + c]!, truth)).toBeLessThan(3);
  });

  it('keeps strong grain as strong as it is around it', () => {
    const truth = painted((_x, _y, chance) => 130 + 20 * chance), made = filled(withBadge(truth));
    const spread = ({ data }: Pixels): number => { const all = inBadge.map((p) => data[p * 4]!), mean = all.reduce((sum, one) => sum + one, 0) / all.length; return Math.sqrt(all.reduce((sum, one) => sum + (one - mean) ** 2, 0) / all.length); };
    expect(spread(made)).toBeGreaterThan(spread(truth) * 0.7);
  });

  it('leaves the given photo and all that lies past the soft rim as it was', () => {
    const photo = withBadge(weave()), before = photo.data.slice(), { data } = filled(photo);
    expect(photo.data).toEqual(before);
    const changed = [...hole.keys()].filter((p) => { const x = p % EDGE, y = Math.floor(p / EDGE); return (x < FROM - 2 || x >= TO + 2 || y < FROM - 2 || y >= TO + 2) && [0, 1, 2, 3].some((c) => data[p * 4 + c] !== before[p * 4 + c]); });
    expect(changed).toEqual([]);
  });

  it('takes no color from a thing that stays beside it', () => {
    const truth = weave(), keep = Uint8Array.from(hole, (_, p) => (p % EDGE >= TO + 2 && p % EDGE < TO + 18 ? 1 : 0)), photo = withBadge(truth);
    keep.forEach((is, p) => { if (is) photo.data.set([200, 30, 30, 255], p * 4); });
    const { data } = filled(photo, keep);
    expect(offBy((p, c) => data[p * 4 + c]!, truth)).toBeLessThan(3);
    expect([...keep.keys()].filter((p) => keep[p]).every((p) => data[p * 4] === 200 && data[p * 4 + 1] === 30)).toBe(true);
  });

  it('refuses a corner that is nowhere else in the photo', () => {
    expect(fillFromPhoto(withBadge(painted((x, y) => (x > 60 && y > 60 ? 200 : 60))), hole).ok).toBe(false);
  });
});
