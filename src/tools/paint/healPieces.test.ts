import { describe, expect, it } from 'vitest';

import { fillTexture } from '@/lib/fill/textureFill';
import { healLineAlong } from './healAlong';
import type { HealRect } from './healRect';

const WIDTH = 640, HEIGHT = 150, MIDDLE = 75, HALF = 7;

/** Heals a dark line across a ground of these tones, and returns the tones of the whole picture. */
async function healedGround(tone: (x: number, y: number) => number): Promise<(x: number, y: number) => number> {
  const at = (x: number, y: number) => (Math.abs(y - MIDDLE) <= HALF ? 20 : tone(x, y));
  const read = ({ x, y, w, h }: HealRect) => ({ width: w, height: h, data: new Uint8Array(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : at(x + (i >> 2) % w, y + Math.floor((i >> 2) / w)))) });
  const { rect, healed } = (await healLineAlong({ radius: 14, kept: [], start: null }, Array.from({ length: WIDTH / 4 }, (_, k) => ({ x: k * 4, y: MIDDLE })), {
    size: { width: WIDTH, height: HEIGHT }, read, strengthAt: () => 1, signal: new AbortController().signal, solid: true,
    cover: ({ width, height }) => ({ rect: { x: 0, y: 0, w: width, h: height }, cover: new Float32Array(width * height).map((_, i) => (Math.abs(Math.floor(i / width) - MIDDLE) <= HALF + 1 ? 1 : 0)) }),
    fill: ({ w, h }, data, state) => Promise.resolve(fillTexture({ width: w, height: h, data }, state)),
  }))!;
  return (x, y) => healed[((y - rect.y) * rect.w + x - rect.x) * 4]!;
}

/** Grain that repeats nowhere. */
const grain = (x: number, y: number): number => {
  const mixed = Math.imul(Math.imul(x, 374761393) + Math.imul(y, 668265263), 1274126177);
  return ((mixed ^ (mixed >>> 15)) >>> 0) % 9;
};

describe('the pieces of a healed line', () => {
  it('meet without a tick and carry on the slanted edges of a thing the line crosses', async () => {
    // The edges lie a third of the way from both ends, where pieces of one length would meet.
    const tone = (x: number, y: number) => { const at = x + (y - MIDDLE) * 0.6; return (at >= 212 && at < 424 ? 70 : 190) + grain(x, y); };
    const healed = await healedGround(tone), off = (x: number, y: number) => healed(x, y) - tone(x, y);
    let [step, wrong] = [0, 0];
    for (let x = 13; x < WIDTH - 14; x += 1) {
      let sum = 0;
      for (let y = MIDDLE - HALF; y <= MIDDLE + HALF; y += 1) { sum += (off(x + 1, y) + off(x + 2, y) - off(x, y) - off(x - 1, y)) / 2; if (Math.abs(off(x, y)) > 40) wrong += 1; }
      step = Math.max(step, Math.abs(sum) / (2 * HALF + 1));
    }
    // With one hard cut every 200 pixels: a step of 11, and dozens of pixels from the wrong side.
    expect(step).toBeLessThan(8);
    expect(wrong).toBeLessThan(6);
  });
});
