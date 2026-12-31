import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { loadHandImage } from '../../../scripts/hand/io';
import { standIn, type StandIn } from './askHands.harness';
import { askLine } from './askLine';
import { askLook } from './askLook';
import type { RunFile } from './askRecord';
import type { Asked } from './askWords';

const made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });

// What `look` shows and what a line counts have to be one picture: when the kit counts a front otherwise, this says so.
it.each([3, 4] as const)('a place read off a look, and the one that a photo brings to its recipe, are those of its thing under front %i, on a photo larger than it is shown', async (front) => {
  const by = 3, one = standIn({ photos: 1, by }), { hands, here } = one, line = { is: 'line', front, given: 'photos/mug.jpg', json: false } as const satisfies Partial<Asked>;
  made.push(one);
  const isGreen = (out: string, spots: readonly (readonly [number, number])[]): boolean[] => {
    const { photos: [row] } = JSON.parse(readFileSync(join(here, out, 'run.json'), 'utf8')) as RunFile, { data, width } = loadHandImage(join(here, out, row!.files[0]!)).photo;
    return spots.map(([x, y]) => { const at = (y * by * width + x * by) * 4; return data[at + 1]! > data[at]! + 30; });
  }, inside = [[85, 50], [155, 50], [85, 135], [155, 135]] as const;
  await askLook({ is: 'look', given: 'photos/mug.jpg', outDir: 'views', json: false }, hands);
  const { seen: { width } } = JSON.parse(readFileSync(join(here, 'views/mug.look.json'), 'utf8')) as { readonly seen: { readonly width: number } }, shown = width / 240;
  // The left half of the thing, by a place on the picture of the look.
  await askLine({ ...line, line: `photo.only([${[80, 45, 120, 140].map((side) => Math.round(side * shown)).join(', ')}]).change(() => [40, 140, 60, 255])`, out: 'out/half', sets: [] }, hands);
  expect(isGreen('out/half', [...inside, [118, 90], [122, 90], [70, 90], [100, 40]])).toEqual([true, false, true, false, true, false, false, false]);
  expect(await askLine({ ...line, line: `(photo, knobs) => photo.find('the mug', own.box).${front === 4 ? 'recolor' : 'color'}(knobs.color)`, sets: [['color', '#2f8b46']], out: 'out/own' }, hands)).toMatchObject({ left: 0 });
  expect(isGreen('out/own', [...inside, [70, 90]])).toEqual([true, true, true, true, false]);
});
