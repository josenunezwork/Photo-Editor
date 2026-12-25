import { describe, expect, it } from 'vitest';

import { cutoutOnGround, GROUND_GRID } from './cutoutOnGround';
import { lightFrom } from './measureShopReady';

const SIDE = GROUND_GRID, GROUND = [176, 192, 200] as const, CUP = [186, 176, 158] as const;
const cup = (x: number, y: number) => x >= 120 && x < 220 && y >= 100 && y < 240;
/** Thrown to the right, soft at its end, and warmer as it gets darker, as in a photo. */
const shade = (x: number, y: number) => (y >= 205 && y < 240 && x >= 220 && x < 300 ? 0.45 + 0.55 * Math.max(0, (x - 240) / 60) : 1);

function photo() {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const at = (y * SIDE + x) * 4, k = shade(x, y), grain = ((x * 7 + y * 13) % 5) - 2;
    for (let c = 0; c < 3; c += 1) data[at + c] = (cup(x, y) ? CUP[c]! - (x - 120) * 0.3 : GROUND[c]! * k * (1 + (1 - c) * 0.06 * (1 - k))) + grain;
    data[at + 3] = 255;
  }
  return { width: SIDE, height: SIDE, data };
}
const mask = (on: (x: number, y: number) => boolean) => Uint8Array.from({ length: SIDE * SIDE }, (_, at) => (on(at % SIDE, Math.floor(at / SIDE)) ? 255 : 0));
const share = (seed: Uint8Array, on: (x: number, y: number) => boolean) => {
  let all = 0, kept = 0;
  seed.forEach((value, at) => { if (on(at % SIDE, Math.floor(at / SIDE))) { all += 1; if (value) kept += 1; } });
  return kept / all;
};

describe('a second look at a cut-out on a coloured ground', () => {
  it('leaves the thrown shadow and gives back the bitten side', () => {
    const bitten = (x: number, y: number) => cup(x, y) && !(x < 128 && y > 140 && y < 170);
    const told = cutoutOnGround(photo(), [mask((x, y) => bitten(x, y) || shade(x, y) < 0.9)]);
    expect(told).not.toBeNull();
    expect(share(told!.seed, cup)).toBeGreaterThan(0.98);
    expect(share(told!.seed, (x, y) => x > 226 && shade(x, y) < 1)).toBeLessThan(0.1);
  });

  it('never takes the colour of the ground for the colour of the light', () => {
    expect(lightFrom({ shade: [173, 190, 198], plain: true }, null)).toBeNull();
  });
});
