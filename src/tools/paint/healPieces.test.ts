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

describe('the pieces of a healed line', () => {
  it('meet without a step where the light changes along the line', async () => {
    const healed = await healedGround((x, y) => 60 + x * 0.25 + ((x * 7 + y * 13) % 5));
    let most = 0;
    for (let x = 12; x < WIDTH - 12; x += 1) {
      let step = 0;
      for (let y = MIDDLE - HALF; y <= MIDDLE + HALF; y += 1) step += (healed(x + 2, y) + healed(x + 1, y) - healed(x, y) - healed(x - 1, y)) / 2 / (2 * HALF + 1);
      most = Math.max(most, Math.abs(step));
    }
    expect(most).toBeLessThan(3);
  });

  it('keep each thing the line crosses to itself', async () => {
    const isThing = (x: number) => x >= 250 && x < 370;
    const healed = await healedGround((x, y) => (isThing(x) ? 60 : 190) + ((x * 7 + y * 13) % 5));
    for (let x = 12; x < WIDTH - 12; x += 1) if (Math.min(Math.abs(x - 250), Math.abs(x - 370)) > 4) expect(Math.abs(healed(x, MIDDLE) - (isThing(x) ? 62 : 192))).toBeLessThan(12);
  });
});
