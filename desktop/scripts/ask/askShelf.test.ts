import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { loadHandImage } from '../../../scripts/hand/io';
import { standIn } from './askHands.harness';
import { askLine } from './askLine';
import type { RunFile } from './askRecord';
import { keptFolder, shelfIn } from './askShelf';
import type { Asked } from './askWords';

const made: string[] = [];
afterEach(() => { for (const here of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const small = { width: 2, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255, 9, 8, 7, 0]) };
const hidden = (folder: string): string => join(folder, '.ask/kept');
const LINE = { is: 'line', front: 4, line: '', given: 'photos/mug.jpg', out: 'out/mug', sets: [], json: false } as const satisfies Asked;
const THING = "photo.find('the mug', [70, 35, 170, 150])";
/** A color of the made picture, in the middle of its thing and at its corner. */
function colorsOf(file: string): { readonly thing: readonly number[]; readonly ground: readonly number[] } {
  const { data, height, width } = loadHandImage(file).photo, at = (x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
  return { thing: at(width >> 1, height >> 1), ground: at(3, 3) };
}

it.each([3, 4] as const)('what one line keeps lies in the output folder, and the next line goes on from it, under front %i', async (front) => {
  const one = standIn(), { asked, hands, here, said } = one, out = join(here, 'out/mug'), run = (line: string): ReturnType<typeof askLine> => askLine({ ...LINE, front, line }, hands), latest = (): RunFile['photos'][number] => (JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')) as RunFile).photos[0]!;
  made.push(here);
  // A line that only keeps makes no picture, and says that and no more.
  expect(await run(`keep('cut', ${THING}.light(0.2))`)).toEqual({ good: 0, check: 0, left: 0 });
  expect([latest().why, said.some((line) => /^Kept for the next line on this photo.*: cut\.$/u.test(line))]).toEqual([expect.stringMatching(/only kept something/u), true]);
  expect(readdirSync(out).sort()).toEqual(['.ask', 'run.json']);
  // The next one is still for that thing: the ground stays as it was. Another start of the box is not the desk.
  const color = front === 4 ? 'recolor' : 'color', onward = `kept('cut').${color}('#2f8b46')`;
  await run(onward);
  const green = colorsOf(join(out, latest().files[0]!));
  expect([green.thing[1]! > green.thing[0]! + 40, green.ground.every((v) => v > 190)]).toEqual([true, true]);
  expect(asked.starts.every(({ desk, front: its }) => desk === false && its === front)).toBe(true);
  // Typed again it is done; once something else is kept under that name it is another picture.
  const before = asked.programs, files = latest().files;
  await run(onward);
  expect([asked.programs, latest().files]).toEqual([before, files]);
  await run("keep('cut', photo.light(0.4))");
  await run(onward);
  expect(latest().files).not.toEqual(files);
  // Another photo under the same name has a shelf of its own.
  writeFileSync(join(here, 'photos/mug.jpg'), readFileSync(join(here, 'photos/jar.jpg')));
  await run(onward);
  expect([latest().state, readdirSync(hidden(out)).filter((name) => !name.endsWith('.json')).length]).toEqual(['left', 1]);
});

it('a line that refused leaves what it had before that step, and the next one goes on from there', async () => {
  const { hands, here } = standIn(), out = join(here, 'out/mug'), run = (line: string): ReturnType<typeof askLine> => askLine({ ...LINE, line }, hands), latest = (): RunFile['photos'][number] => (JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')) as RunFile).photos[0]!;
  made.push(here);
  expect(await run(`${THING}.recolor('#2f8b46').background('#ffffff', {fills: 7})`)).toEqual({ good: 0, check: 0, left: 1 });
  expect(latest().why).toMatch(/kept\('refused'\)/u);
  await run("kept('refused').background('#ffffff', {size: [120, 120]})");
  const { ground, thing } = colorsOf(join(out, latest().files[0]!));
  expect([ground, thing[1]! > thing[0]! + 40]).toEqual([[255, 255, 255], true]);
});

it('a shelf comes back from its folder as it was, clear places too, and a folder that holds another list is refused untouched', () => {
  const out = mkdtempSync(join(tmpdir(), 'ask-shelf-')), prints = new Map([['mug.jpg', 'a']]);
  made.push(out);
  shelfIn(out, prints, 4).lay('cut', small);
  expect([...shelfIn(out, prints, 4).pictures.get('cut')!.pixels.data]).toEqual([...small.data]);
  const [folder] = readdirSync(hidden(out)), list = join(hidden(out), folder!, 'shelf.json');
  writeFileSync(list, '{"is":"another"}');
  expect(() => shelfIn(out, prints, 4)).toThrow(/no shelf that can be read/u);
  expect(readFileSync(list, 'utf8')).toBe('{"is":"another"}');
  // No name leads out of the folder.
  mkdirSync(join(out, 'in')); writeFileSync(join(out, 'mine.png'), 'mine');
  const inside = keptFolder(join(out, 'in'));
  expect(() => { inside.write('../mine.png', new Uint8Array(1)); }).toThrow(/bare name/u);
  expect(() => { inside.remove('../mine.png'); }).toThrow(/bare name/u);
  expect([inside.read('../mine.png'), readFileSync(join(out, 'mine.png'), 'utf8')]).toEqual([null, 'mine']);
});
