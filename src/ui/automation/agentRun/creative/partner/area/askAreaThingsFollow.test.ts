import { expect, it } from 'vitest';
import type { AskAreaThing } from './askAreaThings';
import { askAreaChange, askAreaPlane, followAskAreaThings, isSameToTheRow, recallAskAreaRow, rememberAskAreaRow } from './askAreaThingsFollow';

const SIZE = 100;
type Box = readonly [x: number, y: number, side: number];
const photo = (...boxes: readonly Box[]) => {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255);
  for (const [x, y, side] of boxes) for (let v = y; v < y + side; v += 1) for (let u = x; u < x + side; u += 1) data[(v * SIZE + u) * 4] = 20;
  return askAreaPlane({ width: SIZE, height: SIZE, data });
};
const thing = (id: string, name: string, [x, y, side]: Box): AskAreaThing => {
  const alpha = new Uint8Array(SIZE * SIZE);
  for (let v = y; v < y + side; v += 1) alpha.fill(255, v * SIZE + x, v * SIZE + x + side);
  return { id, name, alpha, area: (side * side) / (SIZE * SIZE), x: 0, y: 0, box: { left: 0, top: 0, width: 1, height: 1 }, person: false, picture: { size: 1, rgba: new Uint8ClampedArray(4) } };
};
const MUG: Box = [10, 10, 30], SPOON: Box = [60, 60, 4], LAMP: Box = [60, 10, 20];

it('lets a thing that is gone leave the row, and brings the same row back when the photo is', () => {
  const mug = thing('0', 'Mug', MUG), spoon = thing('1', 'Spoon', SPOON);
  const things = { documentId: 'photo', revision: 1, docWidth: SIZE, docHeight: SIZE, width: SIZE, height: SIZE, list: [mug, spoon] };
  const before = { things, plane: photo(MUG, SPOON) };
  rememberAskAreaRow(before);
  expect(isSameToTheRow(askAreaChange(before, photo(MUG, SPOON)))).toBe(true);

  const now = photo(MUG), change = askAreaChange(before, now)!;
  expect([...change.things]).toEqual([spoon]);
  expect(recallAskAreaRow('photo', SIZE, SIZE, now)).toBeNull();
  const list = followAskAreaThings(things.list, change.things, [thing('0', 'Thing', MUG)], 8);
  expect(list).toHaveLength(1);
  expect(list[0]).toBe(mug);
  rememberAskAreaRow({ things: { ...things, list }, plane: now });
  // The spoon is smaller than any new thing the row looks for, and still comes back.
  expect(recallAskAreaRow('photo', SIZE, SIZE, photo(MUG, SPOON))).toBe(before);
});

it('keeps the place of a thing that looks different, and puts a new one at the end', () => {
  const mug = thing('0', 'Mug', MUG), spoon = thing('1', 'Spoon', SPOON), other = thing('0', 'Thing', SPOON), lamp = thing('1', 'Mug', LAMP);
  expect(followAskAreaThings([spoon, mug], new Set([spoon]), [lamp, other], 8).map(({ id, name }) => `${id} ${name}`)).toEqual(['1 Spoon', '0 Mug', '2 Mug, 2']);
});
