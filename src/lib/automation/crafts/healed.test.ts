import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { signsOf } from '@/lib/automation/askLook/signs';

import { healSigns } from './healed';

const SIZE = 160, FROM = 50, TO = 110;
type Paint = (x: number, y: number) => readonly [number, number, number];
const isIn = (x: number, y: number): boolean => x >= FROM && x < TO && y >= FROM && y < TO;
const gone = Uint8Array.from({ length: SIZE * SIZE }, (_, p) => (isIn(p % SIZE, Math.floor(p / SIZE)) ? 1 : 0));

function picture(paint: Paint): Pixels {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) data.set([...paint(x, y), 255], (y * SIZE + x) * 4);
  return { width: SIZE, height: SIZE, data };
}
/** Light that rises from left to right, with grain of up to `grain` steps, the same each time. */
function ground(grain: number, slope = 0.2): Paint {
  let seed = 11;
  const noise = Float64Array.from({ length: SIZE * SIZE }, () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return ((seed >>> 16) / 65535 * 2 - 1) * grain; });
  return (x, y) => { const light = Math.round(110 + x * slope + noise[y * SIZE + x]!); return [light, light, light]; };
}
const over = (under: Paint, inside: Paint): Pixels => picture((x, y) => (isIn(x, y) ? inside(x, y) : under(x, y)));
const kinds = (before: Pixels, after: Pixels): string[] => healSigns(before, after, gone).map(({ kind }) => kind);

describe('healSigns', () => {
  it('says nothing of a place that goes on as the ground does, on uneven light and in grain', () => {
    for (const grain of [4, 12]) {
      const metal = ground(grain, 0.4);
      expect(kinds(over(metal, () => [40, 40, 40]), picture(metal))).toEqual([]);
    }
  });

  it('sees a blurred fill that today’s signs let pass, and one of the wrong tone', () => {
    const metal = ground(12), even = ground(0), before = over(metal, () => [40, 40, 40]), blurred = over(metal, even);
    expect(signsOf(before, blurred)).toEqual([]);
    expect(kinds(before, blurred)).toContain('flat');
    expect(kinds(before, over(metal, (x, y) => { const [light] = even(x, y); return [light - 30, light - 30, light - 30]; }))).toContain('smear');
  });

  it('sees a ring of six steps around the place', () => {
    const wall = ground(1), after = picture((x, y) => { const [light] = wall(x, y), isRing = !isIn(x, y) && x >= FROM - 3 && x < TO + 3 && y >= FROM - 3 && y < TO + 3, now = light - (isRing ? 6 : 0); return [now, now, now]; });
    expect(kinds(over(wall, () => [40, 40, 40]), after)).toContain('ring');
  });

  it('sees a red stamp that only became paler, and says where', () => {
    const metal = ground(4), before = over(metal, () => [200, 40, 40]), after = over(metal, (x, y) => { const [light] = metal(x, y); return [light * 0.6 + 80, light * 0.6 + 16, light * 0.6 + 16]; }), signs = healSigns(before, after, gone);
    expect(signs.map(({ kind }) => kind)).toEqual(expect.arrayContaining(['ghost', 'ink']));
    for (const { box } of signs) expect(box.left < TO && box.right > FROM && box.top < TO && box.bottom > FROM).toBe(true);
  });

  it('keeps quiet when a thing was recolored and not taken away', () => {
    const paper: Paint = () => [230, 230, 230];
    expect(kinds(over(paper, () => [200, 40, 40]), over(paper, () => [40, 60, 200]))).toEqual([]);
  });
});
