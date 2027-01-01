/** A set of photos as a value: its table, what is usual, who stands out, and what its verbs hand out. The app's own maths are handed in as they are. */
import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { MOST_LARGER } from '@/lib/automation/askSet/kit';
import { isOddSize, offIn, standsOut, usualOf as usualOfApp } from '@/lib/automation/askSet/measure';
import type { SetFacts } from '@/lib/automation/askSet/types';
import { rimMiddle } from '@/lib/automation/askSet/unlike';
import { gistOf, type PhotoGist } from '@/lib/automation/projectGist/facts';
import { groupsOf as groupsOfApp } from '@/lib/automation/projectGist/groups';

import { alikeOf, checkOf, factsOfGist, groupsOf, oddOf, PhotoSet, usualOf, type PhotoFacts, type PhotoSetKit, type SamePlan, type SetStage, type SetSteps } from './photoSet';
import { groupDoubles, smallCopyOf } from './doubles';
import { blankPicture, type Picture } from './pictures';

type Rgb = readonly [number, number, number];
type Shares = readonly [left: number, top: number, right: number, bottom: number];
interface Line { readonly name: string; readonly did?: readonly string[] }
interface Shot { readonly name: string; readonly set: SetFacts | null; readonly row: PhotoFacts; readonly thumb?: Picture; readonly gist?: PhotoGist }
interface Spec { readonly box?: Shares | null; readonly ground?: Rgb; readonly shadow?: number; readonly width?: number; readonly height?: number; readonly sharp?: number; readonly light?: number; readonly thumb?: Picture }

const WHITE: Rgb = [250, 250, 250];
/** A thing half as wide as it is tall, on its foot, in the middle. */
const standing = (fills: number, foot = 0.9): Shares => [0.5 - fills / 4, foot - fills, 0.5 + fills / 4, foot];
const hanging = (fills: number): Shares => [0.5 - fills / 4, 0.5 - fills / 2, 0.5 + fills / 4, 0.5 + fills / 2];
/** One photo as the app would have measured it; `box` in shares of the picture, null where nothing was found. */
function shot(name: string, { box = standing(0.6), ground = WHITE, height = 1000, light = 200, shadow = 0.05, sharp = 0.7, thumb, width = 1000 }: Spec = {}): Shot {
  // Whole millionths, so that 0.9 less 0.3 is 0.6 here.
  const even = (value: number): number => Math.round(value * 1e6) / 1e6, [left, top, right, bottom] = (box ?? [0, 0, 0, 0]).map(even) as unknown as Shares;
  const set: SetFacts | null = box && { box: { left, top, right, bottom }, foot: bottom, middle: even((left + right) / 2), size: even(Math.max(right - left, bottom - top)), ground, isEven: true, shadow: { strength: shadow, side: 0 }, tint: null };
  return { name, set, row: factsOfGist({ name, width, height, sharp, light, isWritten: false, facts: set, ground: set && { kind: 'even' }, thing: set && { colors: [] } }, ground), ...(thumb ? { thumb } : {}) };
}
/** As a host answers for a list of photos: the functions of askSet/measure.ts, and nothing of its own. */
function stepsOf(sets: readonly (SetFacts | null)[]): SetSteps {
  const found = sets.flatMap((one) => one ?? []), usual = found.length ? usualOfApp(found) : null;
  return { usual, each: sets.map((one) => (one && usual ? { off: offIn(one, usual), isOddSize: isOddSize(one, found), words: Object.fromEntries(standsOut(one, usual).map(({ trait, words }) => [trait, words])) } : null)) };
}
function setOf(shots: readonly Shot[]) {
  const table = new Map(shots.map((one) => [one.name, one])), of = ({ name }: Line): Shot => table.get(name)!, asked = { uncut: [] as string[], whole: [] as string[], steps: 0 }, stages: { readonly stage: SetStage<Line>; readonly names: readonly string[] }[] = [], handed: (readonly Line[])[] = [];
  const kit: PhotoSetKit<Line> = {
    uncutOf: async (one) => { asked.uncut.push(one.name); const { brightness, ground, height, name, sharpness, weight, width } = of(one).row; return { name, width, height, brightness, sharpness, ground, ...(weight === undefined ? {} : { weight }) }; },
    factsOf: async (one) => { asked.whole.push(one.name); return of(one).row; },
    thumbOf: async (one) => of(one).thumb!,
    stepsOf: async (all) => { asked.steps += 1; return stepsOf(all.map((one) => of(one).set)); },
    groupsOf: async (all) => groupsOfApp(all.map((one) => of(one).gist!)),
    mostLarger: MOST_LARGER,
    plan: (stage, all) => { stages.push({ stage, names: all.map(({ name }) => name) }); handed.push(all); return all.map(({ did = [], name }) => ({ name, did: [...did, stage.verb] })); },
    sheetOf: (all, { columns = 0 }) => ({ name: 'sheet.jpg', did: [`${all.length.toString()} in ${columns.toString()}`] }),
  };
  return { photos: new PhotoSet(shots.map(({ name }): Line => ({ name })), kit), asked, stages, handed, kit };
}
const names = (all: readonly Line[]): string[] => all.map(({ name }) => name);
const planOf = ({ stage }: { readonly stage: SetStage<Line> }): Promise<SamePlan> => (stage.verb === 'same' ? stage.plan : Promise.reject(new Error('no same')));
/** What a sentence has to say, in whatever words. */
const says = (sentence: string | undefined, ...parts: readonly string[]): void => { for (const part of parts) expect(sentence).toContain(part); };

/** Five of one kind, and a sixth to be the odd one. */
const five = (): Shot[] => [0.6, 0.62, 0.64, 0.61, 0.63].map((fills, n) => shot(`${'abcde'[n]!}.jpg`, { box: standing(fills), light: [200, 204, 196, 208, 100][n]! }));

it('gives a row for each photo, in the words of a program, and measures each once however often it is asked', async () => {
  const { asked, photos } = setOf([shot('a.jpg'), shot('b.jpg', { width: 800, height: 600, box: standing(0.5) }), shot('none.jpg', { box: null })]);
  const [a, b, none] = await photos.facts;
  expect(a).toEqual({ name: 'a.jpg', width: 1000, height: 1000, brightness: 200 / 255, sharpness: 0.7, ground: '#fafafa', kind: 'plain', box: [224, 192, 416, 576], fills: 0.6, foot: 0.9, shadow: 0.05, colors: [] });
  expect(b).toMatchObject({ width: 800, height: 600, box: [240, 192, 400, 432], fills: 0.5 });
  expect(none).toMatchObject({ kind: 'nothing found', box: null, fills: null, foot: null, shadow: null });
  await photos.facts; await photos.slice(1).usual; await photos.filter(({ name }) => name !== 'b.jpg').check({ fills: 0.5 }); await photos.concat(photos).groups('kind');
  expect(asked.whole).toEqual(['a.jpg', 'b.jpg', 'none.jpg']);
});
it('takes a row from what the app knows of a photo, and refuses one in which a share is no share', async () => {
  const data = new Uint8ClampedArray(240 * 240 * 4), isIn = (x: number, y: number): boolean => x >= 80 && x < 160 && y >= 60 && y < 190;
  for (let p = 0; p < 240 * 240; p += 1) { const x = p % 240, y = Math.floor(p / 240); data.set(isIn(x, y) ? [120 + (x >> 3) % 2 * 24, 60, 40, 255] : [250, 250, 250, 255], p * 4); }
  const photo: Pixels = { width: 240, height: 240, data }, gist = gistOf('jar.jpg', photo, ({ height, width }) => Uint8Array.from({ length: width * height }, (_, p) => (isIn(Math.floor(p % width * 240 / width), Math.floor(Math.floor(p / width) * 240 / height)) ? 255 : 0)));
  expect(factsOfGist(gist, rimMiddle(photo))).toMatchObject({ name: 'jar.jpg', width: 240, height: 240, ground: '#fafafa', kind: 'plain', box: [80, 60, 160, 190], fills: expect.closeTo(130 / 240, 9) as number, foot: expect.closeTo(190 / 240, 9) as number });
  expect(factsOfGist(gistOf('jar.jpg', photo, null), rimMiddle(photo))).toMatchObject({ kind: 'nothing found', box: null, ground: '#fafafa' });
  expect(factsOfGist({ ...gist, isWritten: true }, [0, 0, 0])).toMatchObject({ kind: 'writing', ground: '#000000' });
  const wrong = shot('wrong.jpg');
  expect(await setOf([{ ...wrong, row: { ...wrong.row, ground: '#FAFAFA' } }]).photos.facts).toMatchObject([{ ground: '#fafafa' }]);
  await expect(setOf([{ ...wrong, row: { ...wrong.row, fills: 1.4 } }]).photos.facts).rejects.toThrow(/wrong\.jpg.+fills.+from 0 to 1/u);
  await expect(setOf([{ ...wrong, row: { ...wrong.row, ground: 'white' } }]).photos.facts).rejects.toThrow(/wrong\.jpg.+'#rrggbb'/u);
});

it('tells what is usual: the middle as the app reckons it, the size most have, and on which line they stand', async () => {
  const shots = [shot('e.jpg', { box: standing(0.63), light: 100, width: 800, height: 600 }), ...five().slice(0, 4)], { photos } = setOf(shots);
  expect(await photos.usual).toEqual({ count: 5, width: 1000, height: 1000, brightness: 200 / 255, sharpness: 0.7, ground: '#fafafa', fills: 0.62, foot: 0.9, center: expect.closeTo(0.59, 9) as number, shadow: 0.05, stands: 'foot', even: { fills: 1, foot: 1, box: 1, ground: 1, shadow: 1, tint: 1 } });
  expect(await setOf([0.3, 0.5, 0.7, 0.4].map((fills, n) => shot(`${n.toString()}.jpg`, { box: hanging(fills) }))).photos.usual).toMatchObject({ stands: 'center', center: 0.5, foot: 0.75, fills: null, even: { fills: 0.25, foot: 1 } });
  expect(usualOf(shots.map(({ row }) => row), stepsOf(shots.map(({ set }) => set)))).toEqual(await photos.usual);
  await expect(photos.slice(0, 0).usual).rejects.toThrow('no usual');
  expect(() => usualOf(shots.map(({ row }) => row), stepsOf([null]))).toThrow(/1 photos.+5/u);
});

it('calls odd what is off by more than a person sees where three in four agree, each with its why', async () => {
  const { asked, handed, photos } = setOf([...five(), shot('big.jpg', { box: standing(0.9) }), shot('gray.jpg', { ground: [200, 200, 200] }), shot('h.jpg'), shot('left.jpg', { box: [0.15, 0.3, 0.45, 0.9], shadow: 0.4 })]);
  const odd = await photos.odd();
  expect(odd).toBeInstanceOf(PhotoSet);
  expect(names(odd)).toEqual(['big.jpg', 'gray.jpg', 'left.jpg']);
  // The app's own words for it, the number, and the usual of the set.
  says(odd[0]!.why, 'big.jpg', 'larger than the others', '0.9', '0.61');
  says(odd[1]!.why, 'another ground', '#c8c8c8', '#fafafa');
  says(odd[2]!.why, 'further to the left', '0.3', '0.5', 'a stronger shadow', '0.4', '0.05');
  expect(names(await photos.odd('fills'))).toEqual(['big.jpg']);
  expect(names(await photos.odd('ground'))).toEqual(['gray.jpg']);
  expect(await photos.odd('foot')).toHaveLength(0);
  // One that was handed out with its why is the photo itself: to the set, and to whatever is planned on it.
  expect(photos.includes(odd[0]!)).toBe(true);
  expect(names(photos.filter((one) => !odd.includes(one)))).toEqual(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg', 'h.jpg']);
  expect(odd.each((one) => one)[0]).toEqual({ name: 'big.jpg', did: ['each'] });
  expect(handed[0]![0]).toBe(photos[5]);
  await odd.facts;
  expect(asked.whole).toHaveLength(9);
});
it('calls none odd for the side of its shadow alone or for a handle, unless it is asked for that', async () => {
  const lit = (one: Shot, side: number): Shot => ({ ...one, set: { ...one.set!, shadow: { strength: 0.1, side } }, row: { ...one.row, shadow: 0.1 } });
  const { photos } = setOf([...five().map((one) => lit(one, 0.8)), lit(shot('other lamp.jpg'), -0.8), lit(shot('handle.jpg', { box: [0.43, 0.3, 0.73, 0.9] }), 0.8), lit(shot('beside.jpg', { box: [0.6, 0.3, 0.9, 0.9] }), 0.8)]);
  expect(names(await photos.odd())).toEqual(['beside.jpg']);
  expect(names(await photos.odd('shadow'))).toEqual(['other lamp.jpg']);
});
it('does not call rounding odd in a tight set', async () => {
  const tight = [0.6, 0.601, 0.602, 0.6005, 0.6015, 0.603].map((fills, n) => shot(`${n.toString()}.jpg`, { box: standing(fills, 0.9 + n / 1000), ground: [250 + n % 2, 250, 250 - n % 2], shadow: 0.05 + n / 1000 }));
  expect(await setOf(tight).photos.odd()).toHaveLength(0);
  expect(await setOf(tight).photos.usual).toMatchObject({ even: { fills: 1, foot: 1, ground: 1, shadow: 1 } });
});
it('finds no odd size among pens and jugs, and does not bend one to the size of the other', async () => {
  const { photos, stages } = setOf([0.2, 0.35, 0.5, 0.65, 0.8, 0.95].map((fills, n) => shot(`${n.toString()}.jpg`, { box: standing(fills, 0.97) })));
  expect(await photos.odd('fills')).toHaveLength(0);
  expect(await photos.odd()).toHaveLength(0);
  photos.same();
  expect((await planOf(stages[0]!)).target).toMatchObject({ fills: null, foot: 0.97, center: null });
  photos.slice(0, 2).same(await photos.usual);
  expect((await planOf(stages[1]!)).target).toMatchObject({ fills: null, foot: 0.97 });
  photos.same({ ...await photos.usual, fills: 0.5, ground: null });
  expect((await planOf(stages[2]!)).target).toMatchObject({ fills: 0.5, ground: null });
});
it('lays three in four over the steps it is handed, leaves the size to the app, and knows no odd one among fewer than four', async () => {
  const rows = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].map((name) => shot(name).row), usual = stepsOf([shot('a.jpg').set]).usual;
  const steps = (foot: readonly number[], isOddSize = false): SetSteps => ({ usual, each: foot.map((by) => ({ off: { size: 5, foot: by, middle: 0, ground: 0, shadow: 0, side: 0, tint: 0 }, isOddSize, words: { foot: 'stands lower than the others' } })) });
  expect(oddOf(rows, steps([0.2, 0.1, 0.3, 2]))).toEqual([{ n: 3, name: 'd.jpg', why: expect.stringContaining('stands lower than the others') as string }]);
  expect(oddOf(rows, steps([0.2, 2, 3, 0.1]))).toEqual([]);
  expect(oddOf(rows, steps([0, 0, 0, 0], true), 'fills').map(({ n }) => n)).toEqual([0, 1, 2, 3]);
  const { asked, photos } = setOf([shot('a.jpg'), shot('b.jpg'), shot('big.jpg', { box: standing(0.9) })]);
  expect(await photos.odd()).toHaveLength(0);
  expect(asked.steps).toBe(0);
  expect(() => photos.odd('brightness' as 'fills')).toThrow(/fills, foot, box, ground, shadow, tint.+'brightness'/u);
});

it('groups by a key, the largest first, without waiting for a mask where the key needs none', async () => {
  const { asked, photos } = setOf([shot('a.jpg'), shot('b.jpg', { width: 800, height: 1200 }), shot('c.jpg', { width: 1200, height: 800, ground: [232, 232, 232] }), shot('d.jpg', { width: 800, height: 1200, ground: [252, 252, 252] }), shot('e.jpg', { width: 800, height: 1200, ground: [232, 232, 232] }), shot('f.jpg', { height: 1010, box: null })]);
  const shapes = await photos.groups('shape');
  expect(shapes.map(({ name, photos: some }) => [name, names(some)])).toEqual([['upright', ['b.jpg', 'd.jpg', 'e.jpg']], ['square', ['a.jpg', 'f.jpg']], ['wide', ['c.jpg']]]);
  expect(shapes[0]!.photos).toBeInstanceOf(PhotoSet);
  expect((await photos.groups('ground')).map(({ name, photos: some }) => [name, names(some)])).toEqual([['#fafafa', ['a.jpg', 'b.jpg', 'd.jpg', 'f.jpg']], ['#e8e8e8', ['c.jpg', 'e.jpg']]]);
  expect(asked.whole).toEqual([]);
  expect((await photos.groups('kind')).map(({ name, photos: some }) => [name, some.length])).toEqual([['plain', 5], ['nothing found', 1]]);
  expect((await photos.groups((row) => row.width >= 1000)).map(({ name, photos: some }) => [name, names(some)])).toEqual([['true', ['a.jpg', 'c.jpg', 'f.jpg']], ['false', ['b.jpg', 'd.jpg', 'e.jpg']]]);
  expect(groupsOf([{ name: 'a.jpg', width: 3, height: 2, brightness: 0, sharpness: 0, ground: '#000000' }], 'shape')).toEqual([{ name: 'wide', photos: [0] }]);
  expect(() => photos.groups('color' as 'kind')).toThrow(/'kind', 'ground', 'shape'.+'color'/u);
  await expect(photos.groups(() => null)).rejects.toThrow(/no key.+a\.jpg/u);
});
it('without a key gives the groups of the app, each with its middle and its hardest photo, and those it names with why', async () => {
  const SIDE = 240, drawn = (name: string, thing: Rgb, { busy = false, by = 1, ground = WHITE as Rgb } = {}): Shot => {
    const data = new Uint8ClampedArray(SIDE * SIDE * 4), isIn = (x: number, y: number): boolean => x >= 80 && x < 160 && y >= 60 && y < 190;
    for (let p = 0; p < SIDE * SIDE; p += 1) { const x = p % SIDE, y = Math.floor(p / SIDE), own = isIn(x, y), shade = own ? (x >> 3) % 2 * 24 : busy ? ((x >> 2) + (y >> 2)) % 3 * 40 - 40 : 0; data.set([...(own ? thing : ground).map((v) => (v + shade) * by), 255], p * 4); }
    const photo: Pixels = { width: SIDE, height: SIDE, data }, gist = gistOf(name, photo, ({ height, width }) => Uint8Array.from({ length: width * height }, (_, p) => (isIn(Math.floor(p % width * SIDE / width), Math.floor(Math.floor(p / width) * SIDE / height)) ? 255 : 0)));
    return { name, set: gist.facts, row: factsOfGist(gist, rimMiddle(photo)), gist };
  };
  const THINGS: readonly Rgb[] = [[120, 60, 40], [40, 90, 60], [60, 60, 110], [150, 110, 40]];
  const { photos } = setOf([...THINGS.map((thing, n) => drawn(`plain-${n.toString()}.jpg`, thing)), ...THINGS.map((thing, n) => drawn(`scene-${n.toString()}.jpg`, thing, { busy: true, ground: [150, 130, 100] })), drawn('dark.jpg', THINGS[0]!, { by: 0.45 })]);
  const groups = await photos.groups();
  expect(groups.map(({ name, photos: some }) => [name, some.length])).toEqual([['A', 4], ['B', 4], ['C', 1]]);
  for (const { hardest, middle, photos: some, words } of groups) { expect(some).toBeInstanceOf(PhotoSet); expect(some).toContain(middle); expect(some).toContain(hardest); expect(words).toContain('ground'); }
  expect(groups.odd).toBeInstanceOf(PhotoSet);
  expect(groups.odd.find(({ name }) => name === 'dark.jpg')?.why).toContain('darker');
  expect(photos.includes(groups.odd[0])).toBe(true);
  expect((await photos.groups('kind')).map(({ name }) => name)).toEqual(['plain', 'scene']);
});

/** Stripes, 32 a side unless told; `by`: each value so much lighter. */
function striped(across: boolean, { by = 0, side = 32 } = {}): Picture {
  const picture = blankPicture(side, side);
  for (let p = 0; p < side * side; p += 1) { const at = Math.floor((across ? p % side : Math.floor(p / side)) * 32 / side), value = ((at >> 2) % 2 ? 40 : 200) + by; picture.data.set([value, value, value, 255], p * 4); }
  return picture;
}
it('finds the same photo at another size or saved again, the sharpest first, and no photo that has no copy', async () => {
  const thumbs = [striped(true), striped(false), striped(true, { side: 64 }), striped(true, { by: 3 })];
  expect(alikeOf(thumbs)).toEqual([[2, 0, 3]]);
  expect(alikeOf(thumbs, [{ width: 900, height: 900 }, { width: 900, height: 900 }, { width: 900, height: 600 }, { width: 2000, height: 2000 }])).toEqual([[3, 0]]);
  expect(alikeOf([striped(true), striped(true, { by: 11 })])).toEqual([]);
  expect(alikeOf(thumbs)).toEqual(groupDoubles(thumbs.map((thumb, n) => smallCopyOf(n.toString(), thumb))).map((some) => some.map(Number)));
  const spotted = striped(true);
  spotted.data[(32 * 32 - 1) * 4 + 2]! -= 60;
  expect(alikeOf([striped(true), spotted, striped(false)])).toEqual([]);
  // A thumb may be square whatever its photo is: by the size of the photo, one of another shape is no copy.
  const { asked, photos } = setOf([shot('a.jpg', { thumb: thumbs[0]!, sharp: 0.5 }), shot('other.jpg', { thumb: thumbs[1]! }), shot('a-large.jpg', { thumb: thumbs[2]!, sharp: 0.4, width: 2000, height: 2000 }), shot('a-saved.jpg', { thumb: thumbs[3]!, sharp: 0.8 }), shot('a-cropped.jpg', { thumb: thumbs[0]!, sharp: 0.9, height: 800 })]);
  const alike = await photos.alike();
  expect(alike.map(names)).toEqual([['a-saved.jpg', 'a.jpg', 'a-large.jpg']]);
  expect(alike[0]).toBeInstanceOf(PhotoSet);
  expect(asked.whole).toEqual([]);
  expect(() => (photos as unknown as { readonly alike: (how: unknown) => unknown }).alike({ near: 20 })).toThrow('alike takes nothing');
  await expect(setOf([shot('a.jpg', { thumb: { width: 2, height: 2 } as Picture })]).photos.alike()).rejects.toThrow('This is no picture');
});

it('hands out one target for all, from what is usual among them, and names what would get too soft', async () => {
  const { photos, stages } = setOf([...five(), shot('small.jpg', { width: 300, height: 300 }), shot('none.jpg', { box: null })]);
  const same = photos.same();
  expect(same).toBeInstanceOf(PhotoSet);
  expect(same[0]).toEqual({ name: 'a.jpg', did: ['same'] });
  expect((await photos.usual).even).toMatchObject({ fills: 1, ground: 1 });
  expect(stages.map(({ names: some, stage }) => [stage.verb, some.length])).toEqual([['same', 7]]);
  // The thing of small.jpg is 180 pixels tall, and 0.62 of 1000 are 620: 3.4 times; its own 0.6 of 1500 are 900: 5 times.
  expect(await planOf(stages[0]!)).toEqual({ target: { ground: '#fafafa', size: [1000, 1000], fills: 0.62, foot: 0.9, center: null, light: null, shadow: 0.05 }, names: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg'], alone: [{ name: 'small.jpg', why: expect.stringMatching(/3\.4 times.+\b3\b/u) as string }, { name: 'none.jpg', why: expect.stringContaining('found') as string }] });
  photos.same({ ground: '#E8E8E8', size: [1500, 1500] });
  expect(await planOf(stages[1]!)).toMatchObject({ target: { ground: '#e8e8e8', size: [1500, 1500], fills: null, foot: null }, alone: [{ name: 'small.jpg', why: expect.stringContaining('5.0 times') as string }, { name: 'none.jpg' }] });
  photos.same({ size: '4:5', fills: 0.8, center: 0.5 });
  expect((await planOf(stages[2]!)).target).toMatchObject({ size: [1000, 1250], fills: 0.8, foot: null, center: 0.5 });
  // Only null is named: framed alike, but for what is to stay.
  photos.same({ fills: null, shadow: null, foot: null });
  expect((await planOf(stages[3]!)).target).toEqual({ ground: '#fafafa', size: [1000, 1000], fills: null, foot: null, center: null, light: null, shadow: null });
});
it('makes the same only what is named, takes the usual for `true`, and never touches the light unasked', async () => {
  const { asked, photos, stages } = setOf(five()), own = { ground: null, size: null, fills: null, foot: null, center: null, light: null, shadow: null };
  const targets: readonly (readonly [how: Parameters<typeof photos.same>[0], target: object])[] = [
    [{ ground: '#ffffff' }, { ground: '#ffffff', shadow: undefined }], [{ ground: true }, { ground: '#fafafa', shadow: undefined }], [{ size: true }, { size: [1000, 1000] }], [{ fills: true }, { fills: 0.62 }], [{ foot: true }, { foot: 0.9 }], [{ foot: true, center: null }, { foot: 0.9 }], [{ center: 0.5 }, { center: 0.5 }],
    [{ light: true }, { light: 200 / 255 }], [{ light: 0.5, ground: null }, { light: 0.5 }], [{ ground: true, shadow: true }, { ground: '#fafafa', shadow: 0.05 }],
    [{ light: null }, { ground: '#fafafa', size: [1000, 1000], fills: 0.62, foot: 0.9, shadow: 0.05 }], [{ ground: null }, { size: [1000, 1000], fills: 0.62, foot: 0.9 }], [{ ...await photos.usual, light: true }, { ground: '#fafafa', size: [1000, 1000], fills: 0.62, foot: 0.9, shadow: 0.05, light: 200 / 255 }],
    // As a plan hands it on, with every word said: nothing is left to be framed.
    [{ ground: null, size: null, fills: null, foot: null, light: null, shadow: null }, {}],
  ];
  for (const [n, [how, target]] of targets.entries()) { photos.same(how); expect((await planOf(stages[n]!)).target, JSON.stringify(how)).toEqual({ ...own, ...target }); }
  const before = asked.steps;
  photos.same({ ground: '#ffffff', size: [1200, 1200], fills: 0.7, foot: 0.85 });
  await planOf(stages.at(-1)!);
  expect(asked.steps).toBe(before);
  expect(() => photos.same({ shadow: 0.1 })).toThrow('name that, too');
  const loose = setOf([0.2, 0.35, 0.5, 0.65, 0.8, 0.95].map((fills, n) => shot(`${n.toString()}.jpg`, { box: standing(fills, 0.97) })));
  loose.photos.same({ fills: true });
  await expect(planOf(loose.stages[0]!)).rejects.toThrow('Say a share');
});
it('takes the usual of another set whole, and then asks nothing about its own', async () => {
  const { asked, photos, stages } = setOf([...five(), shot('new.jpg', { box: hanging(0.3), ground: [200, 200, 200], light: 90 }), shot('newer.jpg', { box: hanging(0.4), ground: [200, 200, 200], light: 90 })]);
  const usual = await photos.slice(0, -2).usual;
  expect(asked.steps).toBe(1);
  expect(names(photos.slice(-2).same(usual))).toEqual(['new.jpg', 'newer.jpg']);
  expect(await planOf(stages[0]!)).toEqual({ target: { ground: '#fafafa', size: [1000, 1000], fills: 0.62, foot: 0.9, center: null, light: null, shadow: 0.05 }, names: ['new.jpg', 'newer.jpg'], alone: [] });
  expect(asked.steps).toBe(1);
  photos.slice(-2).same({ ...usual, size: 'square', light: 0.5 });
  expect((await planOf(stages[1]!)).target).toMatchObject({ size: [1000, 1000], light: 0.5, fills: 0.62 });
});
it('refuses a word that same does not know, two lines to stand on, and a share that is none', () => {
  const { photos, stages } = setOf(five());
  expect(() => photos.same({ brightness: 0.5 } as object)).toThrow(/\{ground, size, fills, foot, center, light, shadow\}.+brightness/u);
  expect(() => photos.same({ foot: 0.9, center: 0.5 })).toThrow(/foot.+center.+not on both/u);
  expect(() => photos.same({ fills: 1.4 })).toThrow(/fills.+from 0 to 1/u);
  expect(() => photos.same({ ground: 'white' })).toThrow('not a color');
  expect(() => photos.same({ size: 'huge' })).toThrow('a size is');
  expect(stages).toEqual([]);
});

it('plans a line for each photo by a function or a recipe, and a later stage on what the first gives', () => {
  const { photos, stages } = setOf(five()), work = (one: Line): Line => one;
  const made = photos.slice(1, 3).each(work).save({ format: 'webp', weight: 300 });
  expect(made).toBeInstanceOf(PhotoSet);
  expect([...made]).toEqual([{ name: 'b.jpg', did: ['each', 'save'] }, { name: 'c.jpg', did: ['each', 'save'] }]);
  expect(stages).toEqual([{ stage: { verb: 'each', work }, names: ['b.jpg', 'c.jpg'] }, { stage: { verb: 'save', how: { format: 'webp', weight: 300 } }, names: ['b.jpg', 'c.jpg'] }]);
  expect(photos.each('white ground')[0]).toEqual({ name: 'a.jpg', did: ['each'] });
  expect(() => photos.each(5 as unknown as string)).toThrow(/a function.+a recipe/u);
  expect(() => photos.save({ format: 'gif' as 'png' })).toThrow(/jpg, png, webp, tif.+'gif'/u);
  expect(() => photos.save({ quality: 80 } as object)).toThrow(/\{format, weight, name\}.+quality/u);
  expect(() => photos.save({ name: 'shop.jpg' as unknown as () => string })).toThrow('name is a function');
});

it('gives one picture of them all as a line', () => {
  const { photos } = setOf(five());
  expect(photos.sheet({ labels: [1, 2, 3, 4, 5], columns: 3 })).toEqual({ name: 'sheet.jpg', did: ['5 in 3'] });
  expect(() => photos.sheet({ labels: ['a', 'b'] })).toThrow('one for each of the 5 photos');
  expect(() => photos.sheet({ rows: 2 } as object)).toThrow(/\{labels, columns\}.+rows/u);
  expect(() => photos.slice(0, 0).sheet()).toThrow('no photo');
});

it('holds rows against rules by code, and names each that fails once with all that is wrong with it', () => {
  const a: PhotoFacts = { name: 'a.jpg', width: 1600, height: 1600, brightness: 0.8, sharpness: 0.7, ground: '#ffffff', weight: 400, kind: 'plain', box: [224, 192, 416, 576], fills: 0.6, foot: 0.9, shadow: 0.05, colors: [] };
  const b: PhotoFacts = { ...a, name: 'b.jpg', width: 1200, height: 900, sharpness: 0.3, ground: '#e8e8e8', weight: 800, box: [32, 24, 608, 456], fills: 0.95 }, none: PhotoFacts = { ...a, name: 'none.jpg', kind: 'nothing found', box: null, fills: null, foot: null, shadow: null };
  // a: a tenth free below its foot, the least of its four sides. b: 24 of 480 as seen are free above it, a twentieth of its shorter side.
  const { fail, pass } = checkOf([a, b, none], { size: [1500, 1500], sharpness: 0.5, ground: '#ffffff', weight: 500 });
  expect([pass, fail.map(({ name }) => name)]).toEqual([false, ['b.jpg']]);
  says(fail[0]!.why, '#e8e8e8', '#ffffff', '0.3', '0.5', '800', '500', '1200 by 900', '1500 by 1500');
  const filled = checkOf([a, b, none], { fills: [0.5, 0.9], margin: 0.1 }).fail;
  expect(filled.map(({ name }) => name)).toEqual(['b.jpg', 'none.jpg']);
  says(filled[0]!.why, '0.95', '0.9', '0.05', '0.1');
  expect(filled[1]!.why).not.toContain(';');
  expect(checkOf([a], { margin: [0.1, 0.1], size: [[1600, 1600], [1600, 1600]], ground: ['#000000', '#fdfdfd'] })).toEqual({ pass: true, fail: [] });
  const brand = checkOf([a, b], { colors: ['#1f4d3a', '#ffffff'], fonts: ['Inter'], logo: 'logo.png' }).fail;
  expect(brand.map(({ name }) => name)).toEqual(['b.jpg']);
  says(brand[0]!.why, '#e8e8e8', 'nearest is #ffffff');
  expect(checkOf([{ ...a, weight: undefined }], { weight: [100, 500] }).fail).toMatchObject([{ name: 'a.jpg' }]);
  expect(() => checkOf([a], { blur: 1 } as object)).toThrow(/\{ground, fills, size, sharpness, weight, margin, colors, fonts, logo\}.+blur/u);
  expect(() => checkOf([a], { fonts: ['Inter'], colors: [] })).toThrow('nothing to hold a photo against');
  expect(() => checkOf([a], { fills: 1.4 })).toThrow(/fills.+\[least, most\]/u);
  expect(() => checkOf([a], { size: 'square' as unknown as number })).toThrow(/size.+\[width, height\]/u);
});
it('checks a set, hands the rules out as a stage, and waits for no mask that its rules do not need', async () => {
  const { asked, photos, stages } = setOf([...five(), shot('small.jpg', { width: 300, height: 300, sharp: 0.2 })]);
  const { fail, pass } = await photos.check({ size: 1000, sharpness: [0.5, 1] });
  expect([pass, fail.map(({ name }) => name)]).toEqual([false, ['small.jpg']]);
  says(fail[0]!.why, '0.2', '0.5', '300 by 300', '1000 by 1000');
  expect(asked.whole).toEqual([]);
  expect(stages).toEqual([{ stage: { verb: 'check', rules: { size: 1000, sharpness: [0.5, 1] } }, names: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg', 'small.jpg'] }]);
  expect(await photos.same().check({ fills: [0.55, 0.7] })).toEqual({ pass: true, fail: [] });
  expect(stages.map(({ stage }) => stage.verb)).toEqual(['check', 'same', 'check']);
  expect(() => photos.check({} as object)).toThrow('nothing to hold a photo against');
});

it('stays a set through slice, filter and concat, and is a plain list after map', () => {
  const { kit, photos } = setOf(five());
  expect(photos).toHaveLength(5);
  expect(Array.isArray(photos)).toBe(true);
  for (const part of [photos.slice(-2), photos.filter(({ name }) => name > 'd'), photos.slice(0, 1).concat(photos.slice(4)), photos.toReversed().slice(3), photos.toSorted((one, other) => other.name.localeCompare(one.name)).slice(0, 2)]) { expect(part).toBeInstanceOf(PhotoSet); expect(part).toHaveLength(2); }
  expect(names(photos.toSorted((one, other) => other.name.localeCompare(one.name)))).toEqual(names(photos.toReversed()));
  expect(photos.map(({ name }) => name)).not.toBeInstanceOf(PhotoSet);
  expect(names(photos.slice(0, 1).concat(photos.slice(4)))).toEqual(['a.jpg', 'e.jpg']);
  expect(names(new PhotoSet([...photos].reverse(), kit).slice(0, 2))).toEqual(['e.jpg', 'd.jpg']);
  expect(() => new PhotoSet([{ name: 'a.jpg' }], undefined as unknown as PhotoSetKit<Line>)).toThrow('new PhotoSet(lines, kit)');
});
it('names a photo that would be enlarged too much also where each keeps the share it fills and the picture gets another shape', async () => {
  const { photos, stages } = setOf([shot('wide.jpg', { width: 400, height: 600, box: [0.05, 0.3, 0.95, 0.5] }), shot('tall.jpg', { width: 400, height: 600, box: [0.4, 0.1, 0.6, 0.9] })]);
  photos.same({ ground: '#ffffff', size: [4000, 1200], fills: null, foot: 0.85, light: null, shadow: null });
  const { alone, names: made } = await planOf(stages[0]!);
  expect([alone.map(({ name }) => name), made]).toEqual([['wide.jpg'], ['tall.jpg']]);
});
it('tells no strength of a shadow that nobody measured', async () => {
  const shots = [0.05, 0.05, 0.05, 0.05, 0.4].map((shadow, n) => shot(`${n.toString()}.jpg`, { shadow })), rows = shots.map(({ row }) => ({ ...row, shadow: null })), [odd] = oddOf(rows, stepsOf(shots.map(({ set }) => set)), 'shadow');
  expect([odd?.name, /\d is usual/u.test(odd!.why)]).toEqual(['4.jpg', false]);
});
it('brings the others to one look where a photo of the set was not measured, and names that one', async () => {
  const { handed, kit, stages } = setOf([shot('a.jpg'), shot('gone.jpg'), shot('c.jpg')]), factsOf = (one: Line): Promise<PhotoFacts> => (one.name === 'gone.jpg' ? Promise.reject(new Error('Nobody measured it.')) : kit.factsOf(one));
  const photos = new PhotoSet<Line>(['a.jpg', 'gone.jpg', 'c.jpg'].map((name) => ({ name })), { ...kit, factsOf });
  photos.same();
  expect(await planOf(stages[0]!)).toMatchObject({ names: ['a.jpg', 'c.jpg'], alone: [{ name: 'gone.jpg', why: 'Nobody measured it.' }] });
  expect(names(handed[0]!)).toEqual(['a.jpg', 'gone.jpg', 'c.jpg']);
  photos.slice(1, 2).same();
  await expect(planOf(stages[1]!)).rejects.toThrow('Nobody measured it.');
});
it('takes a ground of more than one color for none, and never for white', async () => {
  const rows = [shot('a.jpg').row, { ...shot('b.jpg', { box: null }).row, ground: null }];
  expect(checkOf(rows, { ground: '#fafafa' }).fail.map(({ name }) => name)).toEqual(['b.jpg']);
  expect(groupsOf(rows, 'ground').map(({ photos }) => photos)).toEqual([[0], [1]]);
});
