import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { checkOf } from '@/lib/automation/programBox/kit/photoSet';
import { unitOf } from '@/lib/automation/programBox/seenUnit';

import { factsTable, samplesOf, stepsOf, tableOf, toldOf, type TableHands } from './factsTable';

const SIDE = 90, names = ['0.jpg', '1.jpg', '2.jpg', '3.jpg'], isIn = (p: number): boolean => { const x = p % SIDE, y = Math.floor(p / SIDE); return x > 30 && x < 60 && y > 25 && y < 70; };
/** A striped block on a ground. */
const block = (ground: readonly [number, number, number]): Pixels => { const data = new Uint8ClampedArray(SIDE * SIDE * 4); for (let p = 0; p < SIDE * SIDE; p += 1) data.set(isIn(p) ? [190 + (p % 7) * 5, 40, 40, 255] : [...ground, 255], p * 4); return { width: SIDE, height: SIDE, data }; };
const thing = (): Uint8Array => Uint8Array.from({ length: SIDE * SIDE }, (_, p) => (isIn(p) ? 255 : 0));
/** A folder of four photos, what is kept of it between runs, and how often a photo was read and its thing found. */
function folder(find: TableHands['find'] = () => Promise.resolve(thing())) {
  const photos = new Map(names.map((name, n) => [name, block([250 - n, 250, 250])])), kept = new Map<string, Uint8Array>(), counts = { read: 0, found: 0 };
  const run = (cutter = 'finder 1'): ReturnType<typeof factsTable> => factsTable({
    cutter, print: (name) => Promise.resolve(photos.get(name)!.data.slice(0, 3).join(' ')),
    load: (name) => { counts.read += 1; return Promise.resolve(photos.get(name) ?? null); }, find: (photo, name) => { counts.found += 1; return find(photo, name); },
    kept: { get: (key) => Promise.resolve(kept.get(key) ?? null), put: (key, bytes) => { kept.set(key, bytes); return Promise.resolve(); } },
  });
  return { photos, kept, counts, run, all: (cutter?: string) => { const table = run(cutter); return Promise.all(names.map((name) => table.whole(name))); } };
}

describe('the table of a set', () => {
  it('neither reads, measures nor cuts a photo again while its bytes are the same, and does all three for one that changed', async () => {
    const { all, counts, photos } = folder(), first = await all();
    expect(counts).toEqual({ read: 4, found: 4 });
    expect(await all()).toEqual(first);
    expect(counts).toEqual({ read: 4, found: 4 });
    photos.set('2.jpg', block([120, 120, 120]));
    const now = await all();
    expect(counts).toEqual({ read: 5, found: 5 });
    expect(now.map((one, n) => one!.row.facts!.ground[0] === first[n]!.row.facts!.ground[0])).toEqual([true, true, false, true]);
  });

  it('measures a thing that is cut out on clear ground as it is seen on white, and not as a dark photo on black', async () => {
    const { photos, run } = folder(), clear = block([0, 0, 0]);
    for (let p = 0; p < SIDE * SIDE; p += 1) if (!isIn(p)) clear.data[p * 4 + 3] = 0;
    photos.set('0.jpg', clear);
    const table = run(), early = toldOf((await table.first('0.jpg'))!), whole = toldOf((await table.whole('0.jpg'))!.row);
    for (const told of [early, whole]) { expect(told.ground).toBe('#ffffff'); expect(told.brightness).toBeGreaterThan(0.7); }
  });

  it('gives what needs no mask as soon as the photo is read, and reads it once for both', async () => {
    let found = (_: Uint8Array): void => undefined, isCut = false;
    const { counts, run } = folder(() => new Promise((resolve) => { found = resolve; })), table = run(), whole = table.whole('0.jpg').then((one) => { isCut = true; return one; }), early = await table.first('0.jpg');
    expect([early!.width, early!.rim, isCut, counts.read]).toEqual([SIDE, [250, 250, 250], false, 1]);
    expect(toldOf(early!)).toMatchObject({ box: null, fills: null, ground: '#fafafa', kind: null });
    found(thing());
    const told = toldOf((await whole)!.row);
    expect(told).toMatchObject({ name: '0.jpg', ground: '#fafafa', kind: 'plain' });
    expect([told.box![0] <= 31, told.box![2] >= 60, told.box![2] < SIDE]).toEqual([true, true, true]);
    expect(told.fills).toBeCloseTo(44 / SIDE, 1);
    expect(counts.read).toBe(1);
  });

  it('asks again for a thing that nobody found, and takes no mask of another finder for one of this', async () => {
    let answers = false;
    const { all, counts } = folder(() => Promise.resolve(answers ? thing() : null));
    expect((await all()).map((one) => [one!.row.isCut, one!.cover])).toEqual(names.map(() => [false, null]));
    answers = true;
    expect((await all()).every((one) => one!.row.isCut && one!.cover!.alpha.length === SIDE * SIDE)).toBe(true);
    expect(counts.found).toBe(8);
    await all();
    expect(counts.found).toBe(8);
    await all('finder 2');
    expect(counts.found).toBe(12);
  });

  it('measures anew what cannot be read from what was kept', async () => {
    const { all, counts, kept } = folder(), first = await all();
    for (const [key, bytes] of kept) kept.set(key, bytes.subarray(0, bytes.length >> 1));
    expect(await all()).toEqual(first);
    expect(counts).toEqual({ read: 8, found: 8 });
  });

  it('cuts two files of the same bytes once, and gives each its own name', async () => {
    const { counts, photos, run } = folder(), table = run();
    photos.set('again.jpg', photos.get('0.jpg')!);
    const [one, other] = await Promise.all([table.whole('0.jpg'), table.whole('again.jpg')]);
    expect([counts, one!.row.name, other!.row.name, other!.row.copy.name, other!.row.facts]).toEqual([{ read: 1, found: 1 }, '0.jpg', 'again.jpg', 'again.jpg', one!.row.facts]);
  });

  it('answers the set in the box with the measures of exactly the photos asked about', async () => {
    const { all } = folder(), rows = (await all()).map((one) => one!.row), { each, usual } = stepsOf([...rows.slice(0, 3), null]);
    expect([usual.width, usual.height, each.map((one) => one?.isOddSize ?? null)]).toEqual([SIDE, SIDE, [false, false, false, null]]);
    expect(tableOf(rows)).toMatchObject({ mostLarger: 3, groups: { groups: [{ names }] }, rows: names.map((name) => ({ name })) });
    expect(names).toEqual(expect.arrayContaining(samplesOf(rows)));
  });

  it('tells the place of a thing just around it, as the shares beside it do', async () => {
    const told = toldOf((await folder().run().whole('0.jpg'))!.row), { fail } = checkOf([told], { margin: [0.2, 0.3] });
    // 20 of 90 are free below it, and 26 above.
    expect([told.box!.map((side) => Math.round(side * SIDE / (told.width / unitOf(told, 3)))), fail]).toEqual([[31, 26, 60, 70], []]);
  });
});
