/** Programs of front 4 over several drawn photos, run with the kit's own commands: what is usual among them is known through the road and through a set, whose photos are each alone in their box. */
import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { runHere } from '@/lib/automation/askDesk/linesHere.harness';
import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import type { CutOut } from '@/lib/automation/askRoad/contract';
import { printOf } from '@/lib/automation/askRoad/passes';
import { takeRoad, type RoadJob } from '@/lib/automation/askRoad/road';
import { declaredIn, recipeFiles } from '@/lib/automation/lineRecipe/recipeFiles';
import { KeptShelf } from '@/lib/automation/programBox/keptShelf';
import type { AskTool } from '@/lib/automation/programBox/kit/photoTools';
import type { Front, ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxQuestion, ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

import { factsTable } from './factsTable';
import { onceForAll, type OnceHands } from './onceForAll';
import { withTable } from './setTable';
import type { RunOne } from './types';

const W = 240, H = 180, isBlue = (data: ArrayLike<number>, p: number): boolean => data[p * 4 + 2]! > data[p * 4]! + 60;
/** A blue block on a ground of its own; the seventh stands higher and is small. */
const drawn = (n: number): Pixels => {
  const data = new Uint8ClampedArray(W * H * 4).fill(255), light = 200 + n * 3, [left, top, right, bottom] = n === 6 ? [90, 30, 140, 100] : [70 + n, 40, 150 + n, 150];
  for (let p = 0; p < W * H; p += 1) { const x = p % W, y = Math.floor(p / W); data.set(x >= left! && x < right! && y >= top! && y < bottom! ? [40, 70, 170] : [light, light, light], p * 4); }
  return { width: W, height: H, data };
};
const shopOf = (count: number): Map<string, Pixels> => new Map(Array.from({ length: count }, (_, n) => [`p${n.toString()}.jpg`, drawn(n)]));
const factsOf = (photos: ReadonlyMap<string, Pixels>, find = vi.fn((photo: Pixels) => Promise.resolve<Uint8Array | null>(Uint8Array.from({ length: W * H }, (_, p) => (isBlue(photo.data, p) ? 255 : 0))))) => ({ find, table: factsTable({ load: (name) => Promise.resolve(photos.get(name) ?? null), print: (name) => { const one = photos.get(name); return one ? printOf(one) : Promise.reject(new Error(name)); }, find, cutter: 'x', kept: { get: () => Promise.resolve(null), put: () => Promise.resolve() } }) });
const cut: CutOut = ({ box: { bottom, left, right, top }, photo: { data: from } }) => {
  const width = right - left, height = bottom - top, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = (y + top) * W + x + left; if (isBlue(from, p)) data.set(from.subarray(p * 4, p * 4 + 4), (y * width + x) * 4); }
  return Promise.resolve({ ok: true, usd: 0, said: 'cut', made: { box: { left, top, right, bottom }, pixels: { width, height, data }, foot: bottom, cutOff: [], exact: true } });
};
type Files = { readonly names: readonly string[]; readonly read: (name: string) => ProgramBoxGiven | null; readonly onResult?: Parameters<typeof runHere>[3] };
/** The box: the kit's commands over these photos, with the tools of the pass behind them. */
const box = (photos: ReadonlyMap<string, Pixels>) => async (program: string, names: readonly string[], tools: ProgramBoxTools, files: Files | undefined, front?: Front) => {
  const ask: AskTool = async (question, own) => { const size = 'own' in question.of ? question.of.own : null, given = await tools.answer({ ...question, own: size && own ? { ...size, data: new Uint8Array(own) } : null } as ProgramBoxQuestion); return { header: given.header, payload: new Uint8ClampedArray(given.data ?? []) as Uint8ClampedArray<ArrayBuffer> }; };
  const all = await runHere(program, [...names, ...files?.names ?? []], (name) => { const one = names.includes(name) ? photos.get(name) : undefined; return one ? { ...one, data: new Uint8Array(one.data) } : files?.read(name) ?? null; }, files?.onResult ?? (() => undefined), ask, front, files && 'isShelf' in files ? { desk: false } : {});
  return { ...all, answer: { did: 'done' as const, say: 'Done.', value: null } };
};
/** Where the blue thing ends in a picture, in hundredths of its height, and its ground. */
const standsIn = ({ data, height, width }: { readonly data: ArrayLike<number>; readonly width: number; readonly height: number }): readonly [size: string, foot: number, ground: number] => { let foot = 0; for (let p = 0; p < width * height; p += 1) if (isBlue(data, p)) foot = Math.floor(p / width) + 1; return [`${width.toString()}x${height.toString()}`, Math.round(foot / height * 100), data[0]!]; };

const road = (photos: ReadonlyMap<string, Pixels>, program: string, front: Front | undefined, find: ReturnType<typeof factsOf>, more: Partial<RoadJob> = {}): RoadJob => {
  const files = [...photos.keys()], run = box(photos);
  return {
    wish: 'Make them one set', files, lists: '', page: 'THE PAGE', task: { words: 'x', about: 'x', pictures: 1 }, pictures: [], cutOut: cut, imagine: vi.fn(), signal: new AbortController().signal, ports: { ask: vi.fn(() => Promise.resolve({ text: '', usd: 0, ms: 1 })), cutout: vi.fn() } as never,
    photo: (name) => Promise.resolve(photos.get(name) ?? null), run: withTable<ProgramBoxTools, NonNullable<Parameters<RoadJob['run']>[2]>>((text, tools, kept, its) => run(text, files, tools, kept, its), find.table, files),
    write: vi.fn<RoadJob['write']>(() => Promise.resolve(`\`\`\`js\n${program}\n\`\`\``)), glance: () => Promise.resolve({ words: '', pictures: [] }), look: 'never', jpeg: () => Promise.resolve(new Uint8Array(2)), onStage: () => undefined, agree: () => Promise.resolve(false),
    ...(front ? { front, shelf: new KeptShelf(new LinesLeft()) } : {}), ...more,
  };
};
const SAME = "const usual = await photos.usual; console.log(JSON.stringify([usual.count, usual.width, usual.foot, usual.ground])); photos.same({ground: '#ffffff', size: [100, 100], fills: 0.6, shadow: 0});";

it('through the road: a program over a few photos is told what is usual among them and brings them to it', async () => {
  const photos = shopOf(3), facts = factsOf(photos), { outcome } = await takeRoad(road(photos, SAME, 4, facts));
  expect(JSON.parse(outcome.printed.split('\n')[0]!)).toEqual([3, W, expect.closeTo(150 / H, 2), expect.stringMatching(/^#c[a-e]/u)]);
  const all = outcome.results.flatMap((one) => (one.kind === 'picture' ? [standsIn({ ...one, data: one.bytes })] : []));
  expect(all).toHaveLength(3);
  for (const [size, foot, ground] of all) expect([size, Math.abs(foot - 83) <= 1, ground]).toEqual(['100x100', true, 255]);
  expect(facts.find).toHaveBeenCalledTimes(3);
});

it('measures nothing for a program that does not speak of them together, and nothing in front 3', async () => {
  const photos = shopOf(3), facts = factsOf(photos), read: string[][] = [], heard = (program: string, front?: Front): Promise<unknown> => { const job = road(photos, program, front, facts); return takeRoad({ ...job, run: withTable<ProgramBoxTools, NonNullable<Parameters<RoadJob['run']>[2]>>((_, __, kept) => { read.push([...kept?.names ?? []]); return Promise.reject(new Error('far enough')); }, facts.table, [...photos.keys()]) }).catch(() => undefined); };
  await heard('photo.light(0.2)', 4);
  await heard('photos.length');
  expect([facts.find.mock.calls.length, read.flat().some((name) => name.startsWith('~plan/'))]).toEqual([0, false]);
  await heard('photos.length', 4);
  expect([facts.find.mock.calls.length, read.at(-1)!.includes('~plan/table.json')]).toEqual([3, true]);
});

/** A set of ten whose writer hands in `program`. */
const setOf = (program: string, photos = shopOf(10), more: Partial<OnceHands> = {}, kept = new Map<string, Pixels>()) => {
  const facts = factsOf(photos), records = new Map<string, RunOne>(), programs = new Map<string, unknown>(), run = vi.fn<OnceHands['run']>((text, names, tools, desk, front) => box(photos)(text, names, tools, desk ?? undefined, front)), wrongs: string[] = [];
  const hands: OnceHands = {
    print: (name) => printOf(photos.get(name)!), load: (name) => Promise.resolve(photos.get(name)!), kept: (name) => Promise.resolve(kept.get(name)!), small: (one) => Promise.resolve('name' in one ? photos.get(one.name)! : kept.get('kept' in one ? one.kept : one.aloneIn)!),
    keep: (name, hash, picture) => { kept.set(`${name} ${hash}`, picture); return Promise.resolve(`${name} ${hash}`); }, record: { get: (key) => Promise.resolve(records.get(key) ?? null), put: (key, one) => { records.set(key, one); return Promise.resolve(); } },
    program: { get: (key) => Promise.resolve((programs.get(key) ?? null) as never), put: (key, one) => { programs.set(key, one); return Promise.resolve(); } }, run, atOnce: { photos: 2, desks: 1 }, table: facts.table,
    work: {
      page: 'page', model: 'large', front: 4, agree: () => Promise.resolve(false), cutOut: cut, imagine: vi.fn(),
      ports: { cutout: vi.fn(), ask: vi.fn(({ words }: { readonly words: string }) => Promise.resolve({ usd: 0, ms: 1, text: JSON.stringify({ pairs: Array.from({ length: Number(/(\d+) pairs? in all/u.exec(words)?.[1]) }, (_, n) => ({ n: n + 1, was: 'x', now: 'x', back: '' })) }) })) } as never,
      talk: ({ tools, turns }) => {
        const isSet = tools.some(({ name }) => name === 'forAll'), reply = JSON.stringify(turns.at(-1)); wrongs.push(reply);
        return Promise.resolve({ blocks: !tools.length ? [{ type: 'text', text: '{"back": []}' }] : isSet && turns.length === 1 ? [{ type: 'tool_use', id: 'a', name: 'forAll', input: { program, note: 'one set' } }] : [{ type: 'tool_use', id: `f${turns.length.toString()}`, name: 'finish', input: { pictures: [], say: 'done', open: '' } }], usd: 0, ms: 1, isCut: false });
      },
    }, ...more,
  };
  return { facts, kept, run, wrongs, go: () => onceForAll({ words: 'Make them one set', files: [...photos.keys()], lists: [] }, hands, new AbortController().signal) };
};

it('through a set: each photo is alone in its box, and is brought to what is usual among all of them', async () => {
  const shop = setOf("photos.same({ground: '#ffffff', size: [100, 100], fills: 0.6, foot: true, shadow: 0});"), end = await shop.go();
  expect(end.rows.map(({ kept: one }) => one !== null)).toEqual(Array.from({ length: 10 }, () => true));
  // The one that stands high and small stands where the others do: `foot: true` names the foot line, and takes what is usual in the set.
  for (const { kept } of end.rows) expect(standsIn(shop.kept.get(kept!)!)).toEqual(['100x100', expect.closeTo(83, -1), 255]);
  const over = shop.run.mock.calls.map(([, names]) => names.length);
  // The whole set is asked once, for a plan, and every photo is then made by itself.
  expect([over.filter((count) => count === 10).length, over.every((count) => count === 1 || count === 10), shop.facts.find.mock.calls.length]).toEqual([1, true, 10]);
}, 30_000);

it('through a set: `photos.usual` is that of the whole set for each, whatever else its program does with its photo', async () => {
  const shop = setOf('const usual = await photos.usual; console.log(`${usual.count} ${usual.foot.toFixed(2)}`); photo.light(usual.foot > 0.5 ? 0.2 : -0.2).save();'), end = await shop.go(), said = await Promise.all(shop.run.mock.results.map(({ value }) => value as ReturnType<OnceHands['run']>));
  expect(end.rows.every(({ kept }) => kept !== null)).toBe(true);
  expect(new Set(said.map(({ printed }) => printed).filter((one) => !one.startsWith('{')))).toEqual(new Set(['10 0.83']));
}, 30_000);

it('what was made of a photo in one set is not taken for what the same program makes of it in another', async () => {
  const program = 'photos.same({ground: null, size: [100, 100], fills: 0.6, shadow: null, light: null});', records = new Map<string, RunOne>(), pictures = new Map<string, Pixels>(), record: OnceHands['record'] = { get: (key) => Promise.resolve(records.get(key) ?? null), put: (key, one) => { records.set(key, one); return Promise.resolve(); } };
  await setOf(program, shopOf(9), { record }, pictures).go();
  const nine = records.size;
  await setOf(program, shopOf(9), { record }, pictures).go();
  expect(records.size).toBe(nine);
  await setOf(program, shopOf(10), { record }, pictures).go();
  expect(records.size).toBe(nine + 10);
}, 30_000);

it('hands the brand of the project into the box of each photo of a set', async () => {
  const shop = setOf('photos.same({ground: brand.colors[0], size: [100, 100], fills: 0.6, shadow: 0});', shopOf(9), { recipes: { files: recipeFiles({ brand: { colors: ['#112233'], fonts: [] } }), declaredIn } }), end = await shop.go();
  expect(end.rows.map(({ kept }) => [...(shop.kept.get(kept ?? '')?.data.slice(0, 3) ?? [])])).toEqual(Array.from({ length: 9 }, () => [17, 34, 51]));
}, 30_000);

it('a program that leaves a photo of its set out says so in words, and does not pass for one that made it', async () => {
  const shop = setOf("photos.slice(-3).same({ground: '#ffffff', size: [100, 100], fills: 0.6, foot: 0.8, light: null, shadow: 0});");
  await expect(shop.go()).rejects.toThrow();
  expect(shop.wrongs.join(' ')).toContain('says nothing of');
}, 30_000);
