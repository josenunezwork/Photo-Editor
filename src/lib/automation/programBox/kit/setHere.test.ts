/** `photos` under front 4: a few photos are done in the box, many leave it as a plan, and what is known of them is the host's table. */
import { expect, it } from 'vitest';

import { isKeptName } from '@/lib/automation/programBox/keptNames';

import { at, made, named, names, ran, type One, type Start } from './lines.harness';
import { fill, type Picture } from './pictures';
import { PLAN_FILE, planAmong, programFor, rulesFor, TABLE_FILE, type SetTable } from './setPlan';

type Four = readonly [number, number, number, number];
/** Each a thing on a ground of its own; the table tells of all of them, in the unit that it names. */
const SHOTS: Readonly<Record<string, readonly [width: number, height: number, box: Four, ground: string]>> = { 'a.jpg': [600, 400, [100, 80, 240, 360], '#d8d8d4'], 'b.jpg': [900, 900, [300, 200, 500, 600], '#bcbcb8'], 'c.jpg': [400, 600, [120, 260, 260, 540], '#e4e4e0'] };
const shot = ([width, height, [left, top, right, bottom], ground]: (typeof SHOTS)[string]): Picture => { const all = fill(width, height, ground); for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) all.data.set([40, 70, 170], (y * width + x) * 4); return { ...all, left: 0, top: 0 }; };
const tableOf = (shots: typeof SHOTS): SetTable & { readonly is: string; readonly version: number } => ({
  is: 'creative-gates-set-table', version: 1, counted: 'own', mostLarger: 2, steps: null, groups: null,
  rows: Object.entries(shots).map(([name, [width, height, box, ground]]) => ({ name, width, height, box, fills: Math.max((box[2] - box[0]) / width, (box[3] - box[1]) / height), foot: box[3] / height, ground, brightness: 0.7, sharpness: 0.8, colors: [], kind: 'plain' as const })),
});
/** Cuts what is blue in the place that is asked for. */
const asks = (shots: typeof SHOTS): Start['ask'] => (header) => {
  const { box: { bottom, left, right, top }, of } = header as unknown as { readonly box: Readonly<Record<'bottom' | 'left' | 'right' | 'top', number>>; readonly of: { readonly file: string } }, { data, width } = shot(shots[of.file] ?? SHOTS['a.jpg']!), wide = right - left, payload = new Uint8ClampedArray(wide * (bottom - top) * 4), ink = [right, bottom, left, top] as [number, number, number, number];
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) { const from = (y * width + x) * 4; if (data[from + 2]! > data[from]! + 60) { payload.set(data.subarray(from, from + 4), ((y - top) * wide + x - left) * 4); ink[0] = Math.min(ink[0], x); ink[1] = Math.min(ink[1], y); ink[2] = Math.max(ink[2], x + 1); ink[3] = Math.max(ink[3], y + 1); } }
  // As the app's own cutter: it hands back the thing without the room that it was asked with.
  const [l, t, r, b] = ink, trimmed = new Uint8ClampedArray(Math.max(0, r - l) * Math.max(0, b - t) * 4);
  for (let y = t; y < b; y += 1) trimmed.set(payload.subarray(((y - top) * wide + l - left) * 4, ((y - top) * wide + r - left) * 4), (y - t) * (r - l) * 4);
  return Promise.resolve({ header: { left: l, top: t, width: r - l, height: b - t, foot: b, step: 'cut' }, payload: trimmed }) as never;
};
const start = (shots: typeof SHOTS, more: Record<string, unknown> = {}): Start => ({ front: 4, ask: asks(shots), files: { ...Object.fromEntries(Object.entries(shots).map(([name, one]) => [name, shot(one)])), [TABLE_FILE]: tableOf(shots), ...more } });
/** Around what is blue in it. */
const boxIn = (one: One): Four => { const { height, width } = one as Extract<One, { kind: 'picture' }>; let [left, top, right, bottom] = [width, height, 0, 0]; for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const [r, , b] = at(one, x, y); if (b! > r! + 60) { left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } } return [left, top, right, bottom]; };
const sizeOf = (one: One): string => (one.kind === 'picture' ? `${one.width.toString()}x${one.height.toString()}` : one.kind), bytes = (one: One | undefined): string => Buffer.from(one!.bytes).toString('base64');
/** A shop's set: each ground as light as its photo was taken, and what is usual among them. */
const reckoned = (shots: typeof SHOTS): SetTable => ({ ...tableOf(shots), steps: { usual: { size: 0.6, foot: 0.8, center: 0.5, middle: 0.5, ground: [240, 240, 238], shadow: 0.05, side: 0, tint: { warm: 0, green: 0 }, width: 600, height: 400 }, each: Object.keys(shots).map(() => ({ off: { size: 0, foot: 0, middle: 0, ground: 0, shadow: 0, side: 0, tint: 0 }, isOddSize: false, words: [] })) } });
const middleOf = (one: One): number[] => { const [left, top, right, bottom] = boxIn(one); return at(one, (left + right) >> 1, (top + bottom) >> 1); };
const TARGET = "{ground: '#ffffff', size: [500, 500], fills: 0.6, foot: 0.85, light: null, shadow: 0}";

it('each photo of a set is a line with its name; front 3 has the plain list that it had', async () => {
  const set = await made('photos.each((one, n) => one.light(n ? 0.3 : -0.3))', [], start(SHOTS)), list = await made('photos.map((one, n) => one.light(n ? 0.3 : -0.3))', [], start(SHOTS)), old = await made('photos.map((one, n) => one.light(n ? 0.3 : -0.3))', [], { ...start(SHOTS), front: 3 });
  expect(names(set)).toEqual(names(list));
  expect(set.map(bytes)).toEqual(list.map(bytes));
  expect(names(old)).toEqual(names(list));
  const told = async (front: 3 | 4): Promise<unknown> => (await ran("say(['each' in photos ? 'a set' : 'a list', Object.getPrototypeOf(photos) === Array.prototype, photos[1].name ?? 'no name', photos.length].join(', '))", [], { ...start(SHOTS), front })).said()!.say;
  expect([await told(3), await told(4)]).toEqual(['a list, true, no name, 3', 'a set, false, b.jpg, 3']);
});

it('`same` brings a few photos to one ground, one size and one line in this box', async () => {
  const all = await made(`photos.same(${TARGET})`, [], start(SHOTS));
  expect(all.map(sizeOf)).toEqual(['500x500', '500x500', '500x500']);
  for (const one of all) {
    const [left, top, right, bottom] = boxIn(one);
    expect(Math.abs(bottom - 425)).toBeLessThanOrEqual(2);
    expect(Math.abs((left + right) / 2 - 250)).toBeLessThanOrEqual(2);
    expect(Math.abs(Math.max(right - left, bottom - top) - 300)).toBeLessThanOrEqual(3);
    expect(at(one, 4, 4)).toEqual([255, 255, 255]);
  }
  // What stands on goes on from what the set made.
  const [first] = await made(`photos.same(${TARGET}).each((one) => one.fit([250, 250]))`, [], start(SHOTS));
  expect(sizeOf(first!)).toBe('250x250');
});

it('`same` touches only what is named, here as in a plan: the light of a photo is its own unless it is asked for', async () => {
  const known = start(SHOTS, { [TABLE_FILE]: reckoned(SHOTS) }), shots = Object.values(SHOTS), blue = [40, 70, 170];
  const isBlue = (one: One): boolean => middleOf(one).every((value, c) => Math.abs(value - blue[c]!) <= 1);
  for (const how of ['', "{ground: '#f4f1ec', size: [500, 500], fills: 0.6, foot: 0.85}"]) expect((await made(`photos.same(${how})`, [], known)).map(isBlue), how).toEqual([true, true, true]);
  const lit = await made('photos.same({light: true})', [], known), ground = await made("photos.same({ground: '#ffffff'})", [], known);
  expect(lit.map(isBlue)).toEqual([false, false, false]);
  // Neither its size nor its place is named, so both are those of the photo.
  for (const all of [lit, ground]) expect(all.map((one) => [sizeOf(one), boxIn(one)])).toEqual(shots.map(([width, height, box]) => [`${width.toString()}x${height.toString()}`, box]));
  expect(ground.map((one) => at(one, 4, 4))).toEqual([[255, 255, 255], [255, 255, 255], [255, 255, 255]]);
  expect(at((await made('photos.same({foot: 0.95, ground: true})', [], known))[0]!, 170, 370)).not.toEqual(at(ground[0]!, 170, 370));
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, n) => [n ? `p${n.toString()}.jpg` : 'a.jpg', SHOTS['a.jpg']!])), table = { [TABLE_FILE]: reckoned(many) }, few = { 'a.jpg': many['a.jpg']!, 'p1.jpg': many['p1.jpg']! };
  for (const how of ['', "{ground: '#ffffff'}", '{light: true, foot: 0.9}', '{size: true, light: null}']) {
    const { plan } = planAmong(await made(`photos.same(${how})`, [], start(many, table)));
    expect(bytes((await made(programFor(plan!, 'a.jpg'), [], start({ 'a.jpg': many['a.jpg']! }, table)))[0]), how).toBe(bytes((await made(`photos.same(${how})`, [], start(few, { [TABLE_FILE]: reckoned(few) })))[0]));
  }
});

it('a photo that a set cannot make is left as it is and told; alone, it says why', async () => {
  const small = { ...SHOTS, 'c.jpg': [400, 600, [180, 280, 210, 330], '#e4e4e0'] as const }, { results, said } = await ran(`photos.same(${TARGET})`, [], start(small));
  expect(names(results).some((name) => name.startsWith('c'))).toBe(false);
  expect([results.length, said()!.say]).toEqual([2, expect.stringMatching(/“c\.jpg” is left as it is: it is too small/u)]);
  await expect(made(`photos.same(${TARGET})`, [], start({ 'a.jpg': [400, 600, [180, 280, 210, 330], '#e4e4e0'] }))).rejects.toThrow('too small');
});

it('more photos than one box takes leave as a plan, and its program makes one of them as this box would', async () => {
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, n) => [n ? `p${n.toString()}.jpg` : 'a.jpg', SHOTS['a.jpg']!])), results = await made(`photos.same(${TARGET}).each((one, n) => one.light(0.05 * n))`, [], start(many)), { others, plan } = planAmong(results);
  expect([others.filter(({ name }) => !isKeptName(name)), plan!.stages.map(({ after, photos, verb }) => [verb, after, photos.length])]).toEqual([[], [['same', null, 9], ['each', 0, 9]]]);
  const own = { 'a.jpg': SHOTS['a.jpg']! }, [one] = await made(programFor(plan!, 'a.jpg'), [], start(own)), [here] = await made(`photos.same(${TARGET}).each((one, n) => one.light(0.05 * n))`, [], start(own));
  expect(bytes(one)).toBe(bytes(here));
  await expect(made('photos.each((one) => one.light(0.1))[0].light(0.2)', [], start(many))).rejects.toThrow('photos.each((one) => one.light(…))');
  expect(results.filter(({ name }) => name === PLAN_FILE)).toHaveLength(1);
});

it('the facts are those of the table in the unit of the lines, and without a table only those are missing', async () => {
  const large = { ...SHOTS, 'b.jpg': [2400, 1800, [800, 400, 1300, 1200], '#bcbcb8'] as const };
  const [plain, dark] = await made("const rows = await photos.facts, its = rows.find(({name}) => name === 'b.jpg'); photos[1].save('plain.jpg'); photos[1].only(its.box).own((picture) => change(picture, () => [0, 0, 0])).save('dark.jpg'); if (its.kind !== 'plain' || photos.filter(({name}) => name !== 'a.jpg').length !== 2) throw new Error('other rows');", [], start(large));
  // The box of the row, laid on the photo as a place of a line, holds the thing and hardly more.
  expect(boxIn(plain!)).toEqual([800, 400, 1300, 1200]);
  expect(boxIn(dark!)[2]).toBe(0);
  expect([at(dark!, 794, 800), at(dark!, 1306, 800)]).toEqual([[188, 188, 184], [188, 188, 184]]);
  const bare = start(SHOTS, { [TABLE_FILE]: {} });
  await expect(made('await photos.facts', [], bare)).rejects.toThrow('Nobody measured “a.jpg”');
  expect(await made('photos.each((one) => one.light(0.2))', [], bare)).toHaveLength(3);
  const sheet = await made("photos.sheet({labels: [1, 2, 3], columns: 3}).save('all.jpg')", [], bare);
  expect([names(sheet), sheet[0]!.kind]).toEqual([['all.jpg'], 'picture']);
});
it('tells nothing of a photo that was changed from what is known of it as it was, and shows it on a sheet as it is now', async () => {
  for (const what of ['facts', 'usual', "groups('ground')", 'odd()', 'alike()', "check({ground: '#ffffff'})"]) await expect(made(`await photos.same(${TARGET}).${what}`, [], start(SHOTS))).rejects.toThrow('as they were');
  // What a set does next goes on, also from what was changed.
  expect(new Set((await made(`photos.save({format: 'png'}).same(${TARGET})`, [], start(SHOTS))).map(sizeOf))).toContain('500x500');
  // In the photos on the sheet stands the ground that the set gave them: none of the grounds they came with.
  const line = await made("photos.same({ground: '#30a050', size: [500, 500], fills: 0.7, foot: 0.85}).sheet({columns: 3})", [], start(SHOTS)), all = line.find((one) => one.kind === 'picture' && one.width > one.height * 1.5)!, { height, width } = all as Extract<One, { kind: 'picture' }>;
  const seen = Array.from({ length: width }, (_, x) => at(all, x, height >> 2).join(' ')), given = Object.values(SHOTS).map(([, , , ground]) => [1, 3, 5].map((from) => Number.parseInt(ground.slice(from, from + 2), 16)).join(' '));
  expect([seen.filter((one) => one === '48 160 80').length > width / 3, given.some((one) => seen.includes(one)), line]).toEqual([true, false, expect.objectContaining({ length: 4 })]);
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, n) => [n ? `p${n.toString()}.jpg` : 'a.jpg', SHOTS['a.jpg']!]));
  await expect(made(`photos.same(${TARGET}).sheet({columns: 4})`, [], start(many))).rejects.toThrow('make it of the finished ones');
  const light = (some: readonly One[]): number => { const { bytes: own } = named(some, 'all.jpg'); return own.reduce((sum, value) => sum + value, 0) / own.length; };
  const plain = await made("photos.sheet({columns: 3}).save('all.jpg')", [], start(SHOTS)), dark = await made("photos.each((one) => one.light(-0.8)).sheet({columns: 3}).save('all.jpg')", [], start(SHOTS));
  expect(light(plain) - light(dark)).toBeGreaterThan(20);
});

it('saves two photos of one name and another ending under two names', async () => {
  const twins = { 'a.jpg': SHOTS['a.jpg']!, 'a.png': SHOTS['b.jpg']! };
  expect(new Set(names(await made("photos.save({format: 'webp'})", [], start(twins)))).size).toBe(2);
});

it('has no usual where no thing was found in any photo, and takes no ground of many colors for white', async () => {
  const none = tableOf(SHOTS), table = { ...none, rows: none.rows.map((row) => ({ ...row, box: null, fills: null, foot: null, ground: null, kind: 'nothing' })), steps: { usual: { size: 0, foot: 0, center: 0, middle: 0, ground: [0, 0, 0], shadow: 0, side: 0, tint: { warm: 0, green: 0 }, width: 600, height: 400 }, each: [null, null, null] } };
  const { said } = await ran("const its = await photos.usual, {pass} = await photos.check({ground: '#ffffff'}); say(JSON.stringify([its.ground, its.foot, its.shadow, pass]))", [], start(SHOTS, { [TABLE_FILE]: table }));
  expect(said()!.say).toBe('[null,null,null,false]');
});

it('takes a check of what is only made after the program, and says that its answer is not there yet', async () => {
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, n) => [n ? `p${n.toString()}.jpg` : 'a.jpg', SHOTS['a.jpg']!])), { plan } = planAmong(await made(`return photos.same(${TARGET}).check({fills: [0.5, 0.7]});`, [], start(many)));
  expect(plan!.stages.map(({ after, verb }) => [verb, after])).toEqual([['same', null], ['check', 0]]);
  expect([rulesFor(plan!, 'a.jpg'), programFor(plan!, 'a.jpg').includes('check')]).toEqual([[{ fills: [0.5, 0.7] }], false]);
  await expect(made(`const {pass} = await photos.same(${TARGET}).check({fills: 0.5});`, [], start(many))).rejects.toThrow('“pass” is not known here');
});

it('a later stage of a plan is planned on what an earlier one will make', async () => {
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, n) => [n ? `p${n.toString()}.jpg` : 'a.jpg', SHOTS['a.jpg']!]));
  expect(planAmong(await made(`photos.each((one) => one.light(0.1)).same(${TARGET})`, [], start(many))).plan!.stages.map(({ after, verb }) => [verb, after])).toEqual([['each', null], ['same', 0]]);
});

it('a thing that is made larger than there is room above its own foot is not cut off: it stands in the middle, and a foot that is named is kept or refused', async () => {
  // Small and high up in its photo, as the seventh of a set may be.
  const high = { 'a.jpg': [240, 180, [90, 30, 140, 100], '#d8d8d4'], 'b.jpg': [240, 180, [70, 40, 150, 150], '#d8d8d4'] } as const, [small, other] = await made("photos.same({ground: '#ffffff', size: [100, 100], fills: 0.6, shadow: 0})", [], start(high));
  expect(boxIn(small!).map((one, n) => (n % 2 ? one : 0))).toEqual([0, 20, 0, 80]);
  // Where there is room it stands where it stood: at 150 of 180.
  expect(boxIn(other!)[3]).toBe(83);
  expect(boxIn((await made("photos.same({ground: '#ffffff', size: [100, 100], fills: 0.6, foot: 0.6, shadow: 0})", [], start(high)))[0]!).filter((_, n) => n % 2)).toEqual([0, 60]);
  await expect(made("photos.same({ground: '#ffffff', size: [100, 100], fills: 0.6, foot: 0.5, shadow: 0})", [], start(high))).rejects.toThrow('beyond the top edge');
  // From edge to edge a pixel of rounding is no thing that is cut off.
  const flat = { 'a.jpg': [204, 163, [4, 72, 193, 105], '#d8d8d4'] } as const;
  expect(boxIn((await made("photos.same({ground: '#ffffff', size: [204, 163], fills: 1, shadow: 0})", [], start(flat)))[0]!).filter((_, n) => n % 2 === 0)).toEqual([0, 204]);
});

it('cuts a thing out with some room around what was measured, by `same` and by a step alone, and tells the box as it was measured', async () => {
  const boxes: number[][] = [], known = start(SHOTS), cutter = known.ask!, watched: Start = { ...known, ask: (header, ...more) => { const { bottom, left, right, top } = (header as unknown as { readonly box: Readonly<Record<'bottom' | 'left' | 'right' | 'top', number>> }).box; boxes.push([left, top, right, bottom]); return cutter(header, ...more); } };
  for (const line of [`photos.same(${TARGET})`, 'photos.same({fills: 0.6})', "photos.each((one) => one.background('#ffffff'))"]) {
    boxes.length = 0;
    await made(line, [], watched);
    expect([line, boxes.length]).toEqual([line, 3]);
    // 140 by 280, and 6 % of each on its sides; the line rounds to whole pixels.
    const first = boxes.find(([left]) => left! < 100)!;
    for (const [n, want] of [91.6, 63.2, 248.4, 376.8].entries()) expect(Math.abs(first[n]! - want), line).toBeLessThanOrEqual(1);
  }
  expect((await ran('say(JSON.stringify((await photos.facts).map(({box}) => box)[2]))', [], known)).said()!.say).toBe('[120,260,260,540]');
});

it('says of a thing that its photo cuts off that it stays at that edge of the new picture, and nothing of the others', async () => {
  const cutOff: typeof SHOTS = { ...SHOTS, 'c.jpg': [400, 600, [0, 260, 140, 540], '#e4e4e0'] }, printed: string[] = [], ask: Start['ask'] = async (...given) => { const one = await (asks(cutOff) as unknown as (...all: unknown[]) => Promise<{ header: { left: number } }>)(...given); return { ...one, header: { ...one.header, cutOff: one.header.left === 0 ? ['left'] : [] } } as never; };
  const all = await made(`photos.same(${TARGET})`, [], { ...start(cutOff), ask, print: (line) => { printed.push(line); } });
  expect([all.length, printed.filter((line) => line.includes('cuts it off'))]).toEqual([3, ['Careful: c.jpg: the photo cuts it off at the left, so it stays at that edge and breaks the one look of the set.']]);
  // Where only the ground is another one it lies where it lay in its photo.
  printed.length = 0;
  await made("photos.same({ground: '#ffffff', shadow: 0})", [], { ...start(cutOff), ask, print: (line) => { printed.push(line); } });
  expect(printed.filter((line) => line.includes('cuts it off'))).toEqual([]);
});
