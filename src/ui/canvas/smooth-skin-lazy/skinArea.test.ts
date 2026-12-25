import { expect, it } from 'vitest';

import { refineSkin, shrink } from './skinArea';

/** A plain face, 200 pixels wide, with a brow, lips and one pimple, in the light given. */
function face(light: number) {
  const width = 240, height = 280, data = new Uint8Array(width * height * 4), found = new Uint8Array(width * height);
  const put = (x0: number, y0: number, w: number, h: number, rgb: readonly number[]) => {
    for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) data.set([...rgb.map((value) => value * light), 255], (y * width + x) * 4);
  };
  put(0, 0, width, height, [70, 90, 120]);
  put(20, 20, 200, 240, [205, 160, 135]);
  put(50, 80, 50, 12, [60, 40, 32]);
  put(85, 200, 70, 24, [165, 85, 80]);
  put(150, 130, 7, 7, [175, 80, 70]);
  // A cheek that reddens little by little, in its middle as red as the lips.
  for (let y = 115; y < 195; y += 1) for (let x = 25; x < 100; x += 1) {
    const flush = Math.exp(-(((x - 62) / 20) ** 2 + ((y - 155) / 20) ** 2));
    put(x, y, 1, 1, [205, 160 - 48 * flush, 135 - 36 * flush]);
  }
  for (let y = 20; y < 260; y += 1) found.fill(255, y * width + 20, y * width + 220);
  const kept = refineSkin({ width, height, data }, found, 200)!;
  return (x: number, y: number) => kept[y * width + x]!;
}

it.each([1, 0.5])('keeps skin, a pimple and a red cheek, and leaves out brow, lips and wall, in light of %s', (light) => {
  const at = face(light);
  for (const [x, y] of [[120, 60], [153, 133], [62, 155]] as const) expect(at(x, y)).toBeGreaterThan(0.95);
  for (const [x, y] of [[75, 86], [120, 212], [8, 140]] as const) expect(at(x, y)).toBeLessThan(0.05);
});

it('averages grain away instead of picking single pixels', () => {
  const data = new Uint8Array(6 * 6 * 4).map((_, i) => ((i >> 2) + Math.floor((i >> 2) / 6)) % 2 ? 200 : 100);
  expect([...new Set(shrink({ width: 6, height: 6, data }, 2).data)]).toEqual([150]);
});
