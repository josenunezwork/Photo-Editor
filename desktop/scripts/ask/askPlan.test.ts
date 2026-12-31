import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { cutOut as cutFree } from '@/lib/automation/cutTool/cutOut';
import { TABLE_FILE } from '@/lib/automation/programBox/kit/setPlan';
import { CAREFUL } from '@/lib/automation/programBox/seenWords';

import { loadHandImage } from '../../../scripts/hand/io';
import { tellFailed } from './askFailed';
import type { Hands } from './askHands';
import { standIn, type StandIn } from './askHands.harness';
import { askLine } from './askLine';
import type { RunFile } from './askRecord';
import type { Asked } from './askWords';

const COUNT = 9, made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const LINE = { is: 'line', front: 4, line: 'photos.each((one) => one.light(0.3))', given: 'photos', out: 'out/set', sets: [], json: false } as const satisfies Asked;
const fresh = (...given: Parameters<typeof standIn>): StandIn => { const one = standIn(...given); made.push(one); return one; };
const rowsOf = (here: string): RunFile['photos'] => (JSON.parse(readFileSync(join(here, 'out/set/run.json'), 'utf8')) as RunFile).photos;
/** Notes the photos of each program, and whether it was handed what is measured. */
const heard = (own: Hands, ran: string[][], tabled: boolean[]): Hands => ({ ...own, openBox: async () => { const box = await own.openBox(); return { ...box, run: (program, job, tools, kept, start) => { ran.push([...job.given.names]); tabled.push(kept?.names.includes(TABLE_FILE) === true); return box.run(program, job, tools, kept, start); } }; } });

it('a line said of more photos than one box holds is carried out photo by photo: samples first, one question at a terminal, and nothing made twice', async () => {
  const questions: string[] = [], { asked, hands, here } = fresh({ photos: COUNT, terminal: { ask: (question) => { questions.push(question); return Promise.resolve(questions.length > 1 ? 'y' : 'n'); } }, askerFor: () => { throw new Error('An asker was built.'); } }), ran: string[][] = [], tabled: boolean[] = [], own = heard(hands, ran, tabled), alone = (): string[] => ran.flatMap((names) => (names.length === 1 ? names : []));
  // After a no the samples stand, and the others are as they were.
  const { good, left } = await askLine(LINE, own);
  expect([good > 0 && good < COUNT, good + left, alone().length]).toEqual([true, COUNT, good]);
  expect(await askLine(LINE, own)).toEqual({ good: COUNT, check: 0, left: 0 });
  expect([alone().length, new Set(alone()).size, questions.length, readdirSync(join(here, 'out/set')).filter((name) => name.endsWith('.jpg')).length]).toEqual([COUNT, COUNT, 2, COUNT]);
  expect([tabled.every(Boolean), asked.starts.every(({ front }) => front === 4)]).toEqual([true, true]);
});

it('what `save` says of name, format and weight holds for a large set too, each photo with its number in it', async () => {
  const { hands, here } = fresh({ photos: COUNT }), out = join(here, 'out/set');
  // Fine grain makes a heavy file: every second photo is saved as a PNG.
  expect(await askLine({ ...LINE, line: "photos.each((one) => one.change((r, g, b, a, x, y) => [r, g - (x * 7919 + y * 104729) % 1 * 60, b, a])).save({weight: 12, name: (row, n) => 'shop-' + (n + 1) + (n % 2 ? '.png' : '.jpg')})" }, hands)).toEqual({ good: COUNT, check: 0, left: 0 });
  // The number is that of the photo in its folder.
  expect(rowsOf(here).map(({ files, name }) => [name, files])).toEqual(readdirSync(join(here, 'photos')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((name, n) => [name, [`shop-${(n + 1).toString()}.${n % 2 ? 'png' : 'jpg'}`]]));
  for (const { files: [file] } of rowsOf(here)) { const bytes = readFileSync(join(out, file!)), isPng = bytes.subarray(1, 4).toString() === 'PNG'; expect([file, isPng, isPng || bytes.length <= 12_000]).toEqual([file, file!.endsWith('.png'), true]); }
});

it('of a large set, too, a photo is to look at where its cut is doubted or the kit warns, and the samples say so before the question', async () => {
  const shown: string[] = [], { hands, here, said } = fresh({ photos: COUNT, terminal: { ask: () => { shown.push(...said); return Promise.resolve('y'); } } }), tools = hands.macTools(''), unsure = { ...hands, macTools: () => ({ ...tools, cut: async (...given: Parameters<typeof cutFree>) => { const one = await cutFree(...given); return one.ok ? { ...one, use: 'look' as const, say: ['Its left rim is not clear.'] } : one; } }) };
  const line = { ...LINE, line: `photos.each((one, n) => { if (n === 1) console.log('${CAREFUL}it leans.'); return n < 2 ? one.light(0.3) : one.find('the thing', [70, 35, 170, 150]).light(0.3); })` };
  expect(await askLine(line, unsure)).toEqual({ good: 1, check: COUNT - 1, left: 0 });
  expect(rowsOf(here).map(({ why }) => [why.includes('It leans.'), why.includes('Its left rim is not clear.')])).toEqual(Array.from({ length: COUNT }, (_, n) => [n === 1, n > 1]));
  expect(shown.some((one) => one.includes('To look at: '))).toBe(true);
});

it('a recipe that a line notes runs by its name on each photo of a large set, and one picture shows them all', async () => {
  const { hands, here } = fresh({ photos: COUNT });
  await askLine({ ...LINE, line: "recipe('lighter', (photo, knobs) => photo.light(knobs.by), {by: 0.3}); photos.sheet({columns: 3})" }, hands);
  expect(await askLine({ ...LINE, line: "photos.each('lighter')" }, hands)).toEqual({ good: COUNT, check: 0, left: 0 });
  expect(readdirSync(join(here, 'out/set')).filter((name) => /photos/u.test(name))).toHaveLength(1);
});

it('a few photos become one set in the box itself: one ground, one size and one line, from what code measured of each', async () => {
  const { asked, hands, here } = fresh({ photos: 3 }), ran: string[][] = [], tabled: boolean[] = [];
  expect(await askLine({ ...LINE, line: "photos.same({ground: '#ffffff', size: [200, 200], fills: 0.6, foot: 0.8, light: null, shadow: 0})" }, heard(hands, ran, tabled))).toMatchObject({ left: 0 });
  expect([ran.every((names) => names.length === 3), tabled.every(Boolean), asked.starts.at(-1)]).toEqual([true, true, { front: 4, desk: false }]);
  for (const { files } of rowsOf(here)) {
    const { data, height, width } = loadHandImage(join(here, 'out/set', files[0]!)).photo, dark = Array.from({ length: height }, (_, y) => y).filter((y) => Array.from({ length: width }, (_, x) => data[(y * width + x) * 4]!).some((v) => v < 120));
    expect([width, height, data[0], Math.abs(dark.at(-1)! - 160) < 4, Math.abs(dark.length - 120) < 5]).toEqual([200, 200, 255, true, true]);
  }
});

it.each([3, COUNT])('one picture of %i photos is that of each photo in it, and a picture that is saved without a word counts', async (photos) => {
  const { hands, here } = fresh({ photos }), none = { good: 0, check: 0, left: 0 }, all = { ...none, good: photos };
  expect(await askLine({ ...LINE, line: "photos.sheet({columns: 3}).save('all.jpg')" }, hands)).toEqual(all);
  expect([rowsOf(here).every(({ files }) => files.join() === 'all.jpg'), tellFailed({ is: 'failed', out: 'out/set', json: false }, hands)]).toEqual([true, all]);
  // Nothing saved and nothing said is no result.
  if (photos < COUNT) expect(await askLine({ ...LINE, line: 'await photos[0]' }, hands)).toEqual({ ...none, left: 3 });
});

it('what the kit warns of is told of the photo it was seen in, also where it names the picture that was made of it', async () => {
  const { hands, here } = fresh({ photos: 3 });
  expect(await askLine({ ...LINE, line: `photos.each((one) => one.light(0.3)); console.log('${CAREFUL}in jar-new.jpg something leans.')` }, hands)).toEqual({ good: 2, check: 1, left: 0 });
  expect(rowsOf(here).filter(({ state }) => state === 'check').map(({ files, name }) => [name, files])).toEqual([['jar.jpg', ['jar-new.jpg']]]);
});
