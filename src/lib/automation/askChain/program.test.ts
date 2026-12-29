import { expect, it } from 'vitest';

import type { ProgramBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';

import { CHAIN_LIMITS, runChain, type ChainEnd } from './conductor';
import { layersOf } from './layers';
import { blank, flat } from './picture';
import { groundSaid, sizeSaid } from './measured';
import { PRELUDE } from './programKit';
import { trimmed } from './trim';
import { lifted, programPort, unmixed } from './programPort';
import { readReply } from './reply';
import { steerPage } from './words';
import type { ChainPorts, ModelAsk, PaintAsk, Pixels, ProgramAsk, ProgramLayer, ProgramMade, State } from './types';

const W = 160, H = 120, inThing = (x: number, y: number): boolean => x >= 60 && x < 90 && y >= 40 && y < 70;
const even = (width: number, height: number, color: readonly number[]): Pixels => { const out = blank(width, height); for (let p = 0; p < width * height; p += 1) out.data.set([...color, 255], p * 4); return out; };
const photo = (): Pixels => { const out = even(W, H, [200, 180, 150]); for (let p = 0; p < W * H; p += 1) if (inThing(p % W, Math.floor(p / W))) out.data.set([30, 30, 40, 255], p * 4); return out; };
const LINES = [{ kind: 'there', words: 'The thing stands there' }], CUT = { doneWhen: LINES, do: 'cutout', of: 'photo', box: [40, 20, 110, 90], thing: 'the thing', as: 'thing' };
const on = (of: string, as = 'made'): string => `${JSON.stringify({ doneWhen: LINES, do: 'program', of, as })}\n\`\`\`js\nconst a = {b: '}'};\n\`\`\``, FINISH = { do: 'finish', picture: 'made', say: 'Done.' };
const layer = (name: string, pixels: Pixels, left = 0, top = 0): ProgramLayer => ({ name, pixels, left, top });
const made = (width: number, height: number, layers: ProgramLayer[], read: string[] = ['photo']): ProgramMade => ({ made: { width, height, layers }, say: '', isLook: false, read });

interface Run { readonly end: ChainEnd; readonly asked: ModelAsk[]; readonly saved: State[]; readonly programs: ProgramAsk[] }
async function run(steers: readonly unknown[], answers: readonly ((ask: ProgramAsk) => ProgramMade)[], ports: Partial<ChainPorts> = {}, looks: unknown[] = []): Promise<Run> {
  const asked: ModelAsk[] = [], saved: State[] = [], programs: ProgramAsk[] = [], left = [...steers], next = [...answers], results = [...looks];
  const end = await runChain({ wish: 'Do it', pictures: [{ name: 'photo', pixels: photo() }], texts: new Map([['prices.csv', 'mug;12']]) }, {
    ask: (one) => { asked.push(one); const said = one.for === 'steer' ? left.shift() ?? { do: 'stop', say: 'no more' } : one.for === 'mask' ? { whole: true, only: true, solid: true, shadow: 'none', see: '' } : one.for === 'hunt' ? { faults: [] } : results.shift() ?? { lines: [{ is: 'yes', see: '' }], other: null }; return Promise.resolve({ text: typeof said === 'string' ? said : JSON.stringify(said), usd: 0.001, ms: 1 }); },
    cutout: (part) => Promise.resolve(new Uint8Array(part.width * part.height).map((_, p) => (part.data[p * 4]! < 100 ? 255 : 0))), fill: () => Promise.resolve(null),
    program: (ask) => { programs.push(ask); return Promise.resolve(next.shift()!(ask)); }, ...ports,
  }, { save: (state) => { saved.push(state); return Promise.resolve(); }, note: () => Promise.resolve() }, { signal: new AbortController().signal, limits: { ...CHAIN_LIMITS, askMs: 60 } });
  return { end, asked, saved, programs };
}
const news = ({ asked }: Run, n: number): string => asked.filter((one) => one.for === 'steer')[n]!.words;

it('lays what a program made over the photo, which stays, and hands it things cut out before', async () => {
  const done = await run([CUT, on('photo'), FINISH], [(ask) => { const [thing] = ask.things; return made(W, H, [layer('photo', ask.pictures.get('photo')!()), layer('Thing', lifted(thing!), 10, 10)], ['photo', 'thing']); }]), picture = done.end.picture!;
  expect([done.end.did, picture.stack.map(({ name, origin }) => [name, origin])]).toEqual(['done', [['photo', 'photo'], ['Thing', 'drawn']]]);
  expect([done.programs[0]!.program, [...done.programs[0]!.texts.keys()], done.programs[0]!.things.map(({ name }) => name)]).toEqual(["const a = {b: '}'};", ['prices.csv'], ['thing']]);
  expect(layersOf(picture, photo())).toMatchObject({ ok: true, value: { frame: null, hidesPhoto: false, layers: [{ name: 'Thing' }] } });
});

it('sends back a photo that is not as it was, an empty layer, one outside, a layer of the wrong size, and nothing at all', async () => {
  const other = even(W, H, [201, 180, 150]), small = even(20, 20, [9, 9, 9]), tries: [string, ProgramLayer[]][] = [
    ['The first layer is not “photo” as it was', [layer('photo', other), layer('a', small)]], ['is empty', [layer('photo', photo()), layer('a', blank(20, 20))]],
    ['lies outside', [layer('photo', photo()), layer('a', small, 500, 5)]], ['fewer or more pixels', [layer('photo', photo()), layer('a', { ...small, width: 21 })]], ['laid nothing over', [layer('photo', photo())]],
  ];
  for (const [say, layers] of tries) { const sent = await run([on('photo')], [() => made(W, H, layers)]); expect([sent.saved.length, news(sent, 1)]).toEqual([1, expect.stringContaining(say)]); }
  const huge = await run([on('')], [() => made(90_000, 10, [layer('a', small)])]);
  expect(news(huge, 1)).toContain('is not possible');
});

it('says what is cut off and what covers another, and never covers what was to stay', async () => {
  const small = even(30, 30, [9, 9, 9]), said = await run([on('', 'made')], [() => made(300, 100, [layer('Ground', even(300, 100, [240, 240, 240])), layer('Mug', small, 20, 20), layer('Vase', small, 40, 20), layer('Bowl', small, 285, 20)])]);
  expect(news(said, 1)).toMatch(/“Bowl” is cut off at the right[\s\S]*“Vase” covers something/u);
  const kept = await run([CUT, { do: 'fill', of: 'photo', masks: [], outline: [[5, 5], [15, 5], [15, 15], [5, 15]], keep: ['thing'], as: 'clean' }, on('clean')], [(ask) => made(W, H, [layer('clean', ask.pictures.get('clean')!()), layer('Text', small, 62, 42)], ['clean'])], { fill: (whole, roles) => { const out = { ...whole, data: whole.data.slice() }; roles.forEach((role, p) => { if (role === 1) out.data.set([90, 180, 150, 255], p * 4); }); return Promise.resolve(out); } });
  expect(news(kept, 3)).toContain('It covers “thing”');
});

it('takes a look for a look and not for a failure, tells an error with its line, and stops after four that failed', async () => {
  const looked = await run([on('photo'), FINISH], [() => ({ made: null, say: 'It printed:\n1200', isLook: true, read: [] })]);
  expect([news(looked, 1), looked.end.refusals]).toEqual([expect.stringContaining('1200'), { 'model to step': 1 }]);
  const bad = (n: number): ProgramMade => ({ made: null, say: `It stopped in line ${n.toString()}: broke`, isLook: false, read: [] }), steps = [1, 2, 3, 4, 5].map((n) => `{"doneWhen": ["x"], "do": "program", "as": "p${n.toString()}"}\n\`\`\`js\nx(${n.toString()})\n\`\`\``), failed = await run(steps, [1, 2, 3, 4, 5].map((n) => () => bad(n)));
  expect([failed.programs.length, news(failed, 1), news(failed, 5)]).toEqual([4, expect.stringContaining('line 1: broke'), expect.stringContaining('failed four times')]);
});

it('judges a new picture beside the photos it was made from, and puts a fault at its place', async () => {
  const small = even(60, 60, [9, 9, 9]), layers = [layer('Ground', even(400, 300, [240, 240, 240])), layer('Mug', small, 200, 100)];
  const sent = await run([on(''), FINISH], [() => made(400, 300, layers, [])], {}, [{ lines: [{ is: 'no', see: 'a rim', on: 2, box: [200, 100, 220, 120] }], other: null }]), look = sent.asked.find((one) => one.for === 'result')!;
  expect([look.pictures.length, look.words.includes('really 400x300'), sent.end.wrong]).toEqual([3, true, ['Line 1 is not true yet: a rim, at [200, 100, 220, 120]']]);
});

it('gives an image model no clear pixel of a frame that is still empty', async () => {
  const parts: PaintAsk[] = [], paint: ChainPorts['paint'] = (ask) => { parts.push(ask); const patch = even(ask.part.width, ask.part.height, [180, 160, 130]); ask.hole.forEach((is, p) => { if (!is) patch.data[p * 4 + 3] = 0; }); return Promise.resolve({ patch, placed: 'known', shift: 0, usd: 0.04, isNew: true }); };
  const wide = await run([on('', 'wide'), { do: 'paint', of: 'wide', outline: [[164, 4], [296, 4], [296, 116], [164, 116]], words: 'The floor goes on.', as: 'made' }], [(ask) => made(300, 120, [layer('photo', ask.pictures.get('photo')!())])], { paint });
  expect([parts.length, parts[0]!.part.data.every((value, at) => at % 4 !== 3 || value === 255)]).toEqual([1, true]);
  expect(wide.saved.at(-1)!.pictures.get('made')!.stack.map(({ origin }) => origin)).toEqual(['photo', 'painted']);
});

it('reads a program behind its object, with braces of its own', () => {
  const read = readReply('{"do": "program", "as": "a"}\n```js\nif (x) { y(); }\n```', () => 'none');
  expect(read).toMatchObject({ ok: true, value: { steps: [{ do: 'program', of: '', program: 'if (x) { y(); }' }] } });
  expect(readReply('{"do": "program", "as": "a"}', () => 'none')).toMatchObject({ ok: false, say: expect.stringContaining('```js') as string });
});

it('offers programs only where there is a box', () => { expect([steerPage(true, true).includes('"do": "program"'), steerPage(true, false).includes('"do": "program"'), steerPage(false, true).includes('{')]).toEqual([true, false, true]); });

it('gives a program nothing but what it was handed, and lifts a thing without its ground at the edge', async () => {
  const from = photo(), cover = new Uint8Array(W * H).map((_, p) => (inThing(p % W, Math.floor(p / W)) ? 255 : inThing(p % W + 1, Math.floor(p / W)) ? 140 : 0)), thing = lifted({ name: 't', box: { left: 55, top: 35, right: 95, bottom: 75 }, cover, from: () => from });
  expect([...thing.data.subarray((10 * 40 + 4) * 4, (10 * 40 + 4) * 4 + 4)]).toEqual([30, 30, 40, 128]);
  const frames: Uint8Array[] = [], port: ProgramBoxPort = { start: (frame) => { frames.push(frame); return Promise.resolve({ frame: null, failed: 'time' }); }, step: () => Promise.resolve({ frame: null, failed: 'time' }), end: () => undefined };
  const said = await programPort(port)({ program: 'photo("x")', pictures: new Map([['photo', () => from]]), things: [], texts: new Map() }, new AbortController().signal), sent = new TextDecoder().decode(frames[0]);
  expect([said, sent.includes('photo.png'), sent.includes('things.json')]).toEqual([{ made: null, isLook: false, read: [], say: 'It stopped: It took too long and was stopped.' }, true, true]);
  expect(flat({ name: '', width: 1, height: 1, stack: [] }).data.length).toBe(4);
});

it('tells how much of an edge is the thing by the two colors that meet there, also where the mask is too small', () => {
  const from = even(40, 20, [230, 220, 210]), cover = new Uint8Array(800);
  for (let p = 0; p < 800; p += 1) { const x = p % 40, share = x < 20 ? 1 : x === 20 ? 0.5 : 0; for (let c = 0; c < 3; c += 1) from.data[p * 4 + c] = [180, 80, 40][c]! * share + from.data[p * 4 + c]! * (1 - share); cover[p] = x < 18 ? 255 : 0; }
  const { data } = unmixed({ name: 't', box: { left: 0, top: 0, right: 40, bottom: 20 }, cover, from: () => from }), at = (x: number): number[] => [...data.subarray((400 + x) * 4, (400 + x) * 4 + 4)];
  expect([at(10)[3], at(19)[3], at(21)[3]]).toEqual([255, 255, 0]);
  expect(at(20)[3]! / 255).toBeCloseTo(0.5, 1);
  expect(at(20).slice(0, 3)).toEqual([180, 80, 40]);
});

it('lets a name be used again for the newer thing, never for what was given, and shows the picture it took for another', async () => {
  const twice = await run([on('photo'), on('photo'), FINISH], [(ask) => made(W, H, [layer('photo', ask.pictures.get('photo')!()), layer('A', even(9, 9, [1, 1, 1]))]), (ask) => made(W, H, [layer('photo', ask.pictures.get('photo')!()), layer('B', even(9, 9, [2, 2, 2]))])]);
  expect([twice.end.did, twice.saved.length, twice.end.picture!.stack[1]!.name, twice.saved[1]!.pictures.get('made')!.stack[1]!.name]).toEqual(['done', 3, 'B', 'A']);
  const given = await run([on('photo', 'photo')], []);
  expect(news(given, 1)).toContain('“photo” was given');
  const other = await run([on('', 'large'), { do: 'fill', of: 'photo', outline: [[5, 5], [15, 5], [15, 15]], on: 1, as: 'x' }], [() => made(300, 200, [layer('Ground', even(300, 200, [240, 240, 240])), layer('A', even(20, 20, [1, 1, 1]), 30, 30)])]);
  expect([news(other, 2).includes('Picture 1 shows large, not photo'), news(other, 2).includes('Picture 2: photo, whole')]).toEqual([true, true]);
});

it('has everything at hand that was made on another way, and knows a thing by the name of its layer', async () => {
  const seen: string[][] = [], back = await run([CUT, on('', 'large'), { ...JSON.parse(on('', 'x').split('\n')[0]!) as object, from: 's0', do: 'mask', of: 'photo', outline: [[60, 40], [89, 40], [89, 69]], as: 'half' }, { from: 's0', do: 'fill', of: 'large', masks: ['mug'], as: 'made' }], [(ask) => { seen.push(ask.things.map(({ name }) => name)); return made(300, 200, [layer('Ground', even(300, 200, [240, 240, 240])), layer('Mug', even(30, 30, [9, 9, 9]), 50, 50)]); }], { fill: (whole) => Promise.resolve(even(whole.width, whole.height, [240, 240, 241])) });
  expect([seen, [...back.saved.at(-1)!.masks.keys()].sort(), back.saved.length, news(back, 4)]).toEqual([[['thing']], ['half', 'thing'], 4, expect.stringContaining('fault of the tool')]);
});

it('has a kit that is a program itself', () => { expect(() => new Function(`return async () => {${PRELUDE}{}}`)).not.toThrow(); });

it('lets a program lay what is to stay over itself, and nothing else', async () => {
  const thing = (color: readonly number[]): ProgramLayer => layer('Thing', even(30, 30, color), 60, 40), keep = { do: 'fill', of: 'photo', outline: [[5, 5], [15, 5], [15, 15]], keep: ['thing'], as: 'filled' }, even0 = { fill: (from: Pixels, roles: Uint8Array) => Promise.resolve({ ...from, data: from.data.map((value, at) => (at % 4 < 3 && roles[at >> 2] === 1 ? value - 40 : value)) }) };
  const go = (color: readonly number[]): Promise<Run> => run([CUT, keep, on('filled'), FINISH], [({ pictures }) => made(W, H, [layer('Photo', pictures.get('filled')!()), thing(color)], ['filled'])], even0);
  const [same, other] = await Promise.all([go([30, 30, 40]), go([200, 30, 40])]);
  expect([same.end.refusals, other.end.refusals['program to state']]).toEqual([{}, 1]);
});

it('takes a program that lays nothing over the picture for a look, and shows places without any step', async () => {
  const { end, asked } = await run([CUT, on('photo', 'check'), { do: 'look', show: [{ picture: 'photo', box: [40, 20, 110, 90] }] }, on('photo').replace('const a', 'const c'), FINISH], [({ pictures }) => made(W, H, [layer('Check', pictures.get('photo')!())]), ({ pictures }) => made(W, H, [layer('Photo', pictures.get('photo')!()), layer('Dot', even(8, 8, [255, 0, 0]), 5, 5)])]);
  expect([end.refusals, news({ asked } as Run, 2).includes('laid nothing over it'), asked.filter((one) => one.for === 'steer')[3]!.pictures.length]).toEqual([{}, true, 2]);
});

it('lays a shadow where its thing stands, whatever place it was given', () => {
  const saved: unknown[] = [], program = `${PRELUDE}{ const bag = {...blank__(20, 40, 100, 50)}; bag.data.fill(255); const s = shadow(bag); done({width: 300, height: 200, layers: [{...s, left: 0, top: 0}, {...bag, left: 200, top: 100}]}); return [s.left, s.top]; }`;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the kit is a program of ours, run here as the box runs it
  const go = new Function('readText', 'savePicture', 'saveFile', 'answer', `return (async () => {${program}})()`) as (...given: unknown[]) => Promise<[number, number]>;
  return go(() => Promise.resolve('{}'), () => undefined, (text: string) => { saved.push(JSON.parse(text)); }, () => undefined).then(([left, top]) => { expect((saved[0] as { layers: unknown[] }).layers[0]).toMatchObject({ left: left + 100, top: top + 50 }); });
});

it('measures a size and asks nobody for it', () => {
  const lines = [{ kind: 'size' as const, words: 'The banner is 2400 by 900 pixels' }, { kind: 'there' as const, words: 'The bag stands there' }];
  expect(sizeSaid(lines, { width: 2400, height: 900 })).toEqual({ lines: [lines[1]], wrong: [] });
  expect(sizeSaid(lines, { width: 1200, height: 900 }).wrong[0]).toContain('is 1200x900');
  expect(sizeSaid([lines[0]!], { width: 2400, height: 900 }).lines).toHaveLength(1);
});

it('takes the ground out of an outline drawn by hand, and leaves a thing alone that looks like its ground', () => {
  const cover = new Uint8Array(W * H).map((_, p) => (p % W >= 57 && p % W < 93 && p >= 37 * W && p < 73 * W ? 255 : 0)), out = trimmed(photo(), cover)!;
  expect([out.every((value, p) => (value > 0) === inThing(p % W, Math.floor(p / W))), trimmed(even(W, H, [200, 180, 150]), cover)]).toEqual([true, null]);
});

it('takes a flat thing out by its corners, finds its edges, and sets it straight', async () => {
  // A card that lies askew on gray: white, with a red corner at its top left.
  const w = 400, h = 300, card = [[100, 60], [300, 90], [280, 240], [80, 210]], all = even(w, h, [120, 120, 120]), left = (a: number[], b: number[], x: number, y: number): boolean => (b[0]! - a[0]!) * (y - a[1]!) - (b[1]! - a[1]!) * (x - a[0]!) >= 0;
  for (let p = 0; p < w * h; p += 1) { const x = p % w, y = Math.floor(p / w); if (card.every((one, n) => left(one, card[(n + 1) % 4]!, x, y))) all.data.set(Math.hypot(x - 100, y - 60) < 40 ? [220, 20, 20, 255] : [250, 250, 250, 255], p * 4); }
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the kit is a program of ours, run here as the box runs it
  const go = new Function('readText', `return (async () => {${PRELUDE}; return straight;})()`) as (read: () => Promise<string>) => Promise<(p: Pixels, corners: number[][], size: object) => Pixels>;
  const straight = await go(() => Promise.resolve('{}')), out = straight(all, card.map(([x, y], n) => [x! + (n % 2 ? 3 : -3), y! + (n < 2 ? -3 : 4)]), { width: 200, height: 150 }), at = (x: number, y: number): number[] => [...out.data.subarray((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)];
  expect([at(1, 1), at(198, 1), at(198, 148), at(1, 148), at(100, 1), at(1, 75)].map(([, g]) => g! > 200)).toEqual([false, true, true, true, true, true]);
  expect(at(100, 75)).toEqual([250, 250, 250]);
});

it('puts things into rows with the same distance between them, on one line, and none too large', async () => {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the kit is a program of ours, run here as the box runs it
  const go = new Function('readText', 'cut', 'resize', `return (async () => {${PRELUDE}; return arrange;})()`) as (...tools: unknown[]) => Promise<(list: Pixels[], place: object) => (Pixels & { left: number; top: number })[]>;
  const resize = (_: Pixels, { height, width }: { height: number; width: number }): Pixels => even(width, height, [9, 9, 9]), arrange = await go(() => Promise.resolve('{}'), (one: Pixels) => one, resize);
  const tall = even(100, 400, [1, 1, 1]), flat = even(300, 100, [1, 1, 1]), ends = (all: (Pixels & { left: number; top: number })[]): number[][] => all.map(({ height, left, top, width }) => [left, left + width, top + height, height]);
  const row = ends(arrange([tall, flat, tall], { left: 0, top: 0, right: 1000, bottom: 300 }));
  expect(row.map(([, , foot]) => foot)).toEqual([row[0]![2], row[0]![2], row[0]![2]]);
  expect([row[0]![3], row[1]![3], Math.abs(row[1]![0]! - row[0]![1]! - (row[2]![0]! - row[1]![1]!)) <= 2, row[1]![0]! > row[0]![1]!]).toEqual([300, 75, true, true]);
  const grid = ends(arrange([tall, tall, tall, tall], { left: 0, top: 0, right: 5000, bottom: 5000, columns: 2, same: true, gap: 50 }));
  // Not larger than 1.3 times, though there is room.
  expect([grid.map(([, , , high]) => high), grid[1]![0]! - grid[0]![1]!, grid[2]![0]]).toEqual([[516, 516, 516, 516], 50, grid[0]![0]]);
  expect(grid[2]![2]! - grid[2]![3]! - grid[0]![2]!).toBe(50);
});

it('measures a ground the person gave a color, and no other color of the wish', () => {
  const wish = 'Set it on a plain light gray ground (#E9E9E7), once in green (#2F6B46).';
  expect([groundSaid(wish, even(100, 80, [233, 233, 231])), groundSaid('Once in green (#2F6B46).', even(100, 80, [1, 1, 1]))]).toEqual([[], []]);
  expect(groundSaid(wish, even(100, 80, [200, 200, 199]))[0]).toContain('#E9E9E7 and is about #C8C8C7');
});

it('takes a look among other steps as what to show after them', () => {
  const read = readReply(JSON.stringify({ do: 'several', steps: [{ do: 'draw', of: 'table', words: 'Take the spoon away.', as: 'clear' }, { do: 'look', show: [{ picture: 'table' }] }] }), () => 'none');
  expect(read.ok && [read.value.steps.map((one) => one.do), read.value.show.map(({ file }) => file), read.value.end]).toEqual([['draw'], ['table'], null]);
});
