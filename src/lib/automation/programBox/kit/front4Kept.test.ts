/** What outlives a program, under front 4: a shelf without the desk, a refused line that goes on, and recipes. */
import { expect, it } from 'vitest';

import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';
import { readBoxFrame } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';

import { at, isGreen, made, names, ran, shelfOf, type One } from './lines.harness';
import { fill, type Picture } from './pictures';
import { PLAN, planAmong, programFor } from './setPlan';

const shelf = { front: 4, desk: false } as const, print = (one: One | undefined): string => Buffer.from(one!.bytes).toString('base64');
/** A plain photo of this size, green in its left quarter. */
const quarter = (width: number, height: number): Picture => { const all = fill(width, height, '#c8c8c4'); for (let p = 0; p < width * height; p += 1) if (p % width < width / 4) all.data.set([40, 160, 70], p * 4); return { ...all, left: 0, top: 0 }; };
const edgeOf = (one: One): number => { let x = 0; while (at(one, x, 3)[0]! < 90) x += 1; return x; };

it('a start says its front, its desk and whether a recipe runs, each only where somebody said it', async () => {
  const started: unknown[] = [], closed = Promise.resolve({ frame: null, failed: 'unavailable' as const });
  const port: ProgramBoxPort = { start: (frame) => { const { desk, front, isRecipe, usual } = readBoxFrame(frame).header as Record<string, unknown>; started.push({ desk, front, isRecipe, usual }); return closed; }, step: () => closed, end: () => undefined };
  const job = { folder: { files: [], open: null }, program: '', readFile: () => Promise.resolve(null) };
  await Promise.allSettled([runProgramInBox(port, job), runProgramInBox(port, { ...job, front: 4, desk: false, isRecipe: true, usual: { width: 600, height: 750 } })]);
  expect(started).toEqual([{}, { front: 4, desk: false, isRecipe: true, usual: { width: 600, height: 750 } }]);
});

it('a shelf that is no desk leaves the road as it is: the same file, the same places, and `keep` and `kept` beside them', async () => {
  const files = { 'a.jpg': quarter(2000, 1000), [KEPT_LIST]: [] }, line = "photo.only([0, 0, 100, 320]).recolor('#a03232')";
  const [road, both, desk] = [await made(line, [], { front: 4, files: { 'a.jpg': files['a.jpg'] } }), await made(line, [], { ...shelf, files }), await made(line, [], { front: 4, files })];
  expect([names(both), print(both[0])]).toEqual([names(road), print(road[0])]);
  // The desk counts its places as the road does, and names what came out in its own way.
  expect([names(desk).includes(names(road)[0]!), print(desk.find(({ kind }) => kind === 'picture'))]).toEqual([false, print(road[0])]);
  const first = await made("await keep('mine', photo.light(-0.4)); await keep('n', 7);", [], { ...shelf, files: { [KEPT_LIST]: [] } });
  const next = await made("photo.say(`it was ${await kept('n')}`).light(0.1); kept('mine').light(0.2).save('b.jpg')", [], { ...shelf, files: shelfOf(first) }), whole = await made("photo.light(-0.4).light(0.2).save('b.jpg')", [], 4);
  expect([names(next).includes('b.jpg'), print(next.find((one) => one.name === 'b.jpg'))]).toEqual([true, print(whole[0])]);
  await expect(made("keep('n', 7)", [], 4)).rejects.toThrow();
});

it('what a refused line had before stays as `refused`, and going on from there is the whole line typed again', async () => {
  const start = { ...shelf, files: { [KEPT_LIST]: [] } }, before = "photo.find(1).recolor('#2f8b46')", after = ".rim(1).background('#ffffff', {size: [300, 300]})", left: One[] = [];
  await expect(made(`${before}.background('#ffffff', {fills: 7})`, [], { ...start, results: left })).rejects.toThrow("kept('refused')");
  expect(left.filter((one) => one.kind === 'picture' && names([one])[0] === 'a-new.jpg')).toEqual([]);
  const [on, whole] = [await made(`kept('refused')${after}`, [], { ...shelf, files: shelfOf(left) }), await made(`${before}${after}`, [], start)];
  expect([names(on), print(on[0])]).toEqual([names(whole), print(whole[0])]);
  // Where nothing outlives a program, nothing is promised.
  await expect(made(`${before}.background('#ffffff', {fills: 7})`, [], 4)).rejects.toThrow(/^(?![^]*refused`)/u);
});

it('a name that is none, written in a comment or caught by the program, does not end the whole program', async () => {
  const files = { [KEPT_LIST]: [] };
  // The kit reads the names of `kept('…')` out of the text before the first line runs: a comment is no call.
  const [commented] = await made("// not kept('a/b')\nphoto.light(0.2).save('b.jpg')", [], { ...shelf, files });
  expect(commented).toBeDefined();
  const [caught] = await made("try { await kept('a/b'); } catch { photo.light(0.2).save('b.jpg'); }", [], { ...shelf, files });
  expect(caught).toBeDefined();
  await expect(made("await kept('a/b')", [], { ...shelf, files })).rejects.toThrow('short name');
});

it('files that are the host\'s own are told to no program', async () => {
  const { said } = await ran("say([files.length, files.filter((name) => name.startsWith('~')).length].join(' '))", [], { front: 4, files: { [`${PLAN}table.json`]: {}, [`${PLAN}part.json`]: {} } });
  expect(said()!.say).toBe('2 0');
});

it('a line noted as a recipe is there for the next program under its name, and only for one of its own front', async () => {
  const first = await made("const greener = recipe('greener', (photo, knobs) => photo.find(1).recolor(knobs.color), {color: '#2f8b46'}); greener();", [], { ...shelf, files: { [KEPT_LIST]: [] } }), files = shelfOf(first);
  const pictures = (all: readonly One[]): readonly One[] => all.filter(({ kind }) => kind === 'picture'), plain = pictures(await made("photo.find(1).recolor('#2f8b46')", [], 4)), red = pictures(await made("photo.find(1).recolor('#b43c32')", [], 4));
  const [again, other] = [pictures(await made('recipes.greener()', [], { ...shelf, files })), pictures(await made("recipes.greener(photo, {color: '#b43c32'})", [], { ...shelf, files }))];
  expect([pictures(first), again, other].map(([one]) => print(one))).toEqual([plain, plain, red].map(([one]) => print(one)));
  expect(isGreen(at(again[0]!, 100, 120))).toBe(true);
  await expect(made('recipes.greyer()', [], { ...shelf, files })).rejects.toThrow('Kept are: “greener”');
  // One of front 3 counts its places otherwise.
  const name = Object.keys(files).find((one) => one.endsWith('greener.json'))!, { value } = JSON.parse(new TextDecoder().decode(files[name] as Uint8Array)) as { readonly value: object };
  expect(value).toMatchObject({ front: 4 });
  await expect(made('recipes.greener()', [], { ...shelf, files: { ...files, [name]: { is: 'value', value: { ...value, front: 3 } } } })).rejects.toThrow('written for front 3');
  await expect(made("recipe('photo', (photo, knobs) => photo.light(0.2))", [], 4)).rejects.toThrow('name of the kit');
});

it('a recipe that the program noted just before is found by its name, by `recipes` and by `photos.each`, and is newer than a kept one of that name', async () => {
  const note = (green: number, photo = 'photo'): string => `recipe('greener', (${photo}, knobs) => ${photo}.only([0, 0, 90, 90]).change(() => [10, knobs.green, 15, 255]), {green: ${green.toString()}}); `, files = { 'a.jpg': quarter(640, 480), 'b.jpg': quarter(480, 640), [KEPT_LIST]: [] };
  const pictures = async (program: string, more: Record<string, unknown> = {}): Promise<string[]> => (await made(program, [], { ...shelf, files: { ...files, ...more } })).filter(({ kind }) => kind === 'picture').map(print);
  const plain = await pictures('photos.each((one) => one.only([0, 0, 90, 90]).change(() => [10, 139, 15, 255]))'), before = shelfOf(await made(note(60), [], { ...shelf, files }));
  expect([plain.length, await pictures(`${note(139)}photos.each('greener')`), await pictures(`${note(139)}photos.each((one) => recipes.greener(one))`), await pictures(`${note(139)}photos.each('greener')`, before)]).toEqual([2, plain, plain, plain]);
  // One that lay there runs by its name, too, and what a program notes changes nothing but the names.
  expect(await pictures("photos.each('greener')", before)).toEqual(await pictures('photos.each((one) => recipes.greener(one))', before));
  await expect(pictures(`${note(139)}recipes.greener = () => photos[0]`)).rejects.toThrow();
  await expect(pictures(`${note(139)}photos.each('greyer')`)).rejects.toThrow('Kept are: “greener”');
  await expect(pictures("photos.each('greener')")).rejects.toThrow('No recipe is kept as “greener”');
  // It is kept as its text, so a value that stands beside it is not there, neither now nor for the next program.
  await expect(pictures("const by = 0.2; recipe('softer', (photo) => photo.light(by)); photos.each('softer')")).rejects.toThrow('is a knob');
});

it('a recipe noted in the same line runs by its name over more photos than one box holds, each in a box of its own', async () => {
  const program = "recipe('greener', (photo, knobs) => photo.only([0, 0, 90, 90]).change(() => [10, knobs.green, 15, 255]), {green: 139}); photos.each('greener')", all = Object.fromEntries(Array.from({ length: 9 }, (_, n) => [n ? `p${n.toString()}.jpg` : 'a.jpg', quarter(320, 240)]));
  const first = await made(program, [], { ...shelf, files: { ...all, [KEPT_LIST]: [] } }), { plan } = planAmong(first), one = { 'p3.jpg': all['p3.jpg']! };
  const pictures = async (line: string, files: Record<string, unknown>): Promise<string[]> => (await made(line, [], { ...shelf, files })).filter(({ kind }) => kind === 'picture').map(print);
  expect([first.filter(({ kind }) => kind === 'picture').length, await pictures(programFor(plan!, 'p3.jpg'), { ...one, ...shelfOf(first) })]).toEqual([0, await pictures(program, { ...one, [KEPT_LIST]: [] })]);
});

it('a place in a recipe is the same share of every photo it runs on, also of one smaller than a photo is seen', async () => {
  for (const [front, whole] of [[3, 640], [4, 1000]] as const) for (const wide of [400, 2000]) {
    const [one] = await made(`photo.only([0, 0, ${whole * 0.375}, ${whole / 2}]).change(() => [10, 30, 15, 255])`, [], { front, isRecipe: true, files: { 'a.jpg': quarter(wide, wide / 2) } });
    expect([front, wide, edgeOf(one!) / wide]).toEqual([front, wide, 0.375]);
  }
});
