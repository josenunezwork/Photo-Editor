import { describe, expect, it } from 'vitest';
import { takeLeftovers } from './leftovers';

const W = 260, H = 180;

describe('what a thing leaves along its outline', () => {
  it('takes the shadow it threw along, and leaves another thing and the ground', () => {
    const data = new Uint8ClampedArray(W * H * 4), roles = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const p = y * W + x, shade = Math.max(0, 1 - Math.max(0, (x - 150) / 24)) * (x >= 150 && y >= 88 && y < 124 ? 1 : 0), light = 1 - 0.6 * shade;
      let color = [190 * light, 186 * light, 180 * light];
      if (x >= 20 && x < 72 && y >= 65 && y < 115) color = [20, 30, 110];
      if (x >= 90 && x < 150 && y >= 60 && y < 120) { color = [180, 50, 40]; roles[p] = 1; }
      data.set([...color, 255], p * 4);
    }
    const shown = takeLeftovers({ width: W, height: H, data }, roles, 1)!, at = (x: number, y: number) => shown[y * W + x]!;
    expect([at(120, 90), at(154, 105), at(160, 105)]).toEqual([1, 1, 1]);
    expect([at(50, 90), at(120, 160), at(230, 90)]).toEqual([0, 0, 0]);
    expect(roles[105 * W + 160]).toBe(1);
  });
});
