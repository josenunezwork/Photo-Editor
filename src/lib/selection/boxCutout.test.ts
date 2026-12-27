import { expect, it } from 'vitest';
import { cutOutInBox } from './boxCutout';

/** A red cup beside a gray spoon on a table with some grain. */
function table() {
  const width = 72, height = 48, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const cup = (x - 22) ** 2 + (y - 24) ** 2 < 144, spoon = x > 48 && x < 62 && y > 20 && y < 28, grain = (x * 7 + y * 13) % 9;
    data.set(cup ? [180 + grain, 50, 40, 255] : spoon ? [150, 152 + grain, 155, 255] : [205 + grain, 180, 140, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

it('takes the thing in the box and not the one beside it', async () => {
  const picture = table(), found = (await cutOutInBox(picture, { x: 6, y: 8, width: 34, height: 32 }))!;
  const at = (x: number, y: number) => found[y * picture.width + x];
  expect([at(22, 24), at(13, 24), at(8, 10), at(55, 24)]).toEqual([1, 1, 0, 0]);
  const spoon = (await cutOutInBox(picture, { x: 45, y: 16, width: 21, height: 16 }))!;
  expect([spoon[24 * picture.width + 55], spoon[24 * picture.width + 22], spoon[17 * picture.width + 46]]).toEqual([1, 0, 0]);
});

it('finds nothing where the box has no ground around it', async () => {
  expect(await cutOutInBox(table(), { x: 0, y: 0, width: 72, height: 48 })).toBeNull();
});
