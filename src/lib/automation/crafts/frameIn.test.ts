import { describe, expect, it } from 'vitest';

import type { Named } from '@/lib/automation/programBox/kit/setting';
import { lowest } from '@/lib/automation/programBox/kit/setting';

import { contactLine, frameIn, type FrameAsk, type Framed } from './frameIn';

function shape(width: number, height: number, isIn: (x: number, y: number) => boolean = () => true, more: Partial<Named> = {}): Named {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (isIn(x, y)) data.set([90, 90, 90, 255], (y * width + x) * 4);
  return { width, height, left: 0, top: 0, data, ...more };
}
function framed(thing: Named, ask: FrameAsk): Extract<Framed, { ok: true }> {
  const made = frameIn(thing, ask);
  if (!made.ok) throw new Error(made.say);
  return made;
}

describe('frameIn', () => {
  it('keeps a small thing sharp: a smaller canvas where it may be, never under 1000, else more room around it', () => {
    const ask = { width: 2000, height: 2000, most: 1.5 }, small = framed(shape(600, 600), { ...ask, smaller: true });
    expect(small.canvas).toEqual({ width: 1125, height: 1125 });
    expect(small.scale).toBeCloseTo(1.5, 6);
    expect(framed(shape(300, 300), { ...ask, smaller: true })).toMatchObject({ canvas: { width: 1000, height: 1000 }, thing: { width: 450 } });
    const same = framed(shape(600, 600), ask);
    expect(same).toMatchObject({ canvas: { width: 2000, height: 2000 }, thing: { left: 550, top: 550, width: 900, height: 900 } });
    expect(same.say).toHaveLength(1);
  });

  it('leaves alone what fits already, with a logo in the free corner', () => {
    const made = framed(shape(800, 800), { width: 1000, height: 1000, smaller: true, logo: { ...shape(40, 40), left: 930, top: 930 } });
    expect(made).toMatchObject({ canvas: { width: 1000, height: 1000 }, thing: { left: 100, top: 100, width: 800, height: 800 }, logo: { left: 930, top: 930, width: 40, height: 40 }, say: [] });
    expect(made.scale).toBeCloseTo(1, 6);
  });

  it('stands a thing with a hanging cable on the line of the others, where its lowest pixel would lift it', () => {
    const plain = shape(200, 300), cable = shape(200, 330, (x, y) => y < 300 || (x >= 10 && x < 14)), ask = { width: 1000, height: 1000, foot: 900 };
    expect(lowest(cable) - lowest(plain)).toBe(30);
    expect([contactLine(plain), contactLine(cable)]).toEqual([300, 300]);
    expect([framed(plain, ask).thing.top, framed(cable, ask).thing.top]).toEqual([510, 510]);
  });

  it('makes room for the logo when pixels meet it, and not when only the boxes do', () => {
    const ask = { width: 1000, height: 1000, logo: { ...shape(100, 100), left: 800, top: 800 } }, { thing } = framed(shape(800, 800), ask);
    expect(thing.top + thing.height).toBeLessThanOrEqual(788);
    expect(thing.left + thing.width / 2).toBeCloseTo(500, 0);
    expect(framed(shape(800, 800, (x, y) => Math.hypot(x + 0.5 - 400, y + 0.5 - 400) < 400), ask).thing).toEqual({ left: 100, top: 100, width: 800, height: 800 });
  });

  it('lays a side that the photo cut on the edge, and refuses what would be lost on the canvas', () => {
    const { thing } = framed(shape(200, 300, undefined, { cutOff: ['bottom'] }), { width: 1000, height: 1000, foot: 900 });
    expect(thing.top + thing.height).toBe(1000);
    expect(frameIn(shape(50, 50), { width: 1000, height: 1000 }).ok).toBe(false);
  });
});
