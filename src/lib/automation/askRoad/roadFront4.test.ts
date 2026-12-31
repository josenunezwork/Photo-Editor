import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { finds, H, photo, runHere, W } from '@/lib/automation/askDesk/linesHere.harness';
import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { WALK_PAGE } from '@/lib/automation/askLook/look';
import { declaredIn, recipeFiles } from '@/lib/automation/lineRecipe/recipeFiles';
import { outName } from '@/lib/automation/programBox/keptNames';
import { LEARNED_KEPT, RECIPE_KEPT } from '@/lib/automation/programBox/lineRecipeRules';
import type { AskTool } from '@/lib/automation/programBox/kit/photoTools';
import { KeptShelf } from '@/lib/automation/programBox/keptShelf';
import { learnedTold } from '@/lib/automation/projectGist/note';
import type { Front, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxQuestion } from '@/lib/automation/programBox/programBoxRun';

import type { CutOut } from './contract';
import { files, photos, thing } from './kitRun.harness';
import { takeRoad, type RoadJob } from './road';
import { coverOn } from './wrongIn';

const js = (program: string): string => `\`\`\`js\n${program}\n\`\`\``;
/** A road whose box is `run`; nobody looks, for these tests end before a look or hand in what they need. */
const road = (run: RoadJob['run'], more: Partial<RoadJob> = {}): RoadJob => ({
  wish: 'Make it lighter', files, lists: '', page: 'THE PAGE', task: { words: 'Make it lighter', about: 'a.jpg: photo', pictures: 1 }, pictures: [{ jpeg: new Uint8Array(1), width: 80, height: 60 }],
  run, photo: (name: string) => Promise.resolve(photos[name] ?? null), ports: { ask: vi.fn(), cutout: vi.fn(), paint: vi.fn() } as never, cutOut: vi.fn(thing), imagine: vi.fn(), signal: new AbortController().signal,
  write: () => Promise.resolve(js("answer({say: 'Done.'});")), glance: () => Promise.resolve({ words: 'It answered.', pictures: [] }), look: 'never', jpeg: () => Promise.resolve(new Uint8Array(2)), onStage: () => undefined, agree: () => Promise.resolve(false), ...more,
});

it('hands the front of its guide on with every program, and none where nobody said one', async () => {
  const said: (Front | undefined)[] = [], stops: RoadJob['run'] = (_program, _tools, _kept, front) => { said.push(front); return Promise.reject(new Error('far enough')); };
  await expect(takeRoad(road(stops, { front: 4 }))).rejects.toThrow('far enough');
  await expect(takeRoad(road(stops))).rejects.toThrow('far enough');
  expect(said).toEqual([4, undefined]);
});

const [LEFT] = finds(), WHITE = "ground('#ffffff', {shadow: false})";
/** The blue thing, cut along its edge, as a cutter hands it over. */
const blue = (given: Pixels): { readonly box: NonNullable<typeof LEFT>['box']; readonly pixels: Pixels } => {
  const { box } = LEFT!, width = box.right - box.left, height = box.bottom - box.top, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) data.set(given.data.subarray(((y + box.top) * W + box.left) * 4, ((y + box.top) * W + box.right) * 4), y * width * 4);
  return { box, pixels: { width, height, data } };
};
const refuses: CutOut = ({ photo: of }) => Promise.resolve({ ok: false, usd: 0, say: 'a rest of the old ground is at its rim', isRefused: true, nearly: { thing: { ...blue(of), foot: LEFT!.box.bottom, cutOff: [], exact: false }, is: 'it', why: 'a rest', wrong: [{ left: 60, top: 60, right: 80, bottom: 80, what: 'ground', say: 'too much' }] } });
/** The box with the commands of today, in which the kept list still means the desk: what a program hands back is its `result`, and that is the picture the person gets. */
const deskBox = (heard: ProgramBoxResult[] = []): RoadJob['run'] => async (program, tools, kept) => {
  let made: ProgramBoxResult | null = null;
  const ask: AskTool = async (question, own) => { const size = 'own' in question.of ? question.of.own : null, given = await tools.answer({ ...question, own: size && own ? { ...size, data: new Uint8Array(own) } : null } as ProgramBoxQuestion); return { header: given.header, payload: new Uint8ClampedArray(given.data ?? []) as Uint8ClampedArray<ArrayBuffer> }; };
  const all = await runHere(`await handedBack(await (async () => {${program}\n})());`, ['a.jpg', ...kept!.names], (name) => (name === 'a.jpg' ? { ...photo(), data: new Uint8Array(photo().data) } : kept!.read(name)), (one) => { heard.push(one); if (one.kind === 'picture' && one.name.startsWith('~kept/result~')) made = one; kept!.onResult!(one); }, ask);
  return { ...all, results: [...all.results, ...(made ? [{ ...(made as ProgramBoxResult & { kind: 'picture' }), name: 'a-new.png' }] : [])], answer: { did: 'done', say: 'Done.', value: null } };
};
const onShelf = (writes: string[], shelf: KeptShelf, more: Partial<RoadJob> = {}): RoadJob & { readonly write: ReturnType<typeof vi.fn<RoadJob['write']>> } => ({
  ...road(deskBox(), { wish: 'Put the jar on white', files: ['a.jpg'], photo: (name) => Promise.resolve(name === 'a.jpg' ? photo() : null), cutOut: vi.fn(refuses), shelf, ports: { ask: vi.fn(() => Promise.resolve({ text: '', usd: 0, ms: 1 })), cutout: vi.fn() } as never, ...more }),
  write: vi.fn<RoadJob['write']>(() => Promise.resolve(js(writes.shift()!))),
});
const apart = (one: ArrayLike<number>, other: ArrayLike<number>): number => (one.length === other.length ? Array.from(one).filter((value, at) => value !== other[at]).length : Infinity);

it('goes on from what a refused cut had: the pixels are those of the whole line typed again, and its writer is told of it', async () => {
  const shelf = new KeptShelf(new LinesLeft());
  shelf.lay('result', photo());
  const job = onShelf([`return photo.find('the jar', [50, 50, 150, 190]).${WHITE};`, `return kept('refused').rim(2).${WHITE};`], shelf), end = await takeRoad(job);
  const typed = new KeptShelf(new LinesLeft()), caught: ProgramBoxResult[] = [];
  typed.layMask('found1', LEFT!.cover, { width: W, height: H }, 'a.jpg');
  const lies = typed.files((one) => { caught.push(one); });
  await runHere(`await handedBack(await (async () => {return found[1].rim(2).${WHITE};\n})());`, ['a.jpg', ...lies.names], (name) => (name === 'a.jpg' ? { ...photo(), data: new Uint8Array(photo().data) } : lies.read(name)), lies.onResult);
  typed.takeIn(caught);
  const [one] = end.outcome.results;
  expect([job.write.mock.calls.length, one?.name, apart((one as { bytes: Uint8Array }).bytes, typed.pictures.get('result')!.pixels.data)]).toEqual([2, 'a-new.png', 0]);
  expect(String(job.write.mock.calls[1]![0])).toContain('refused: a mask, not right yet in 1 place');
  // The `result` of the wish before is none of this one.
  expect(String(job.write.mock.calls[1]![0])).not.toContain('- result');
  expect(apart(coverOn({ ...blue(photo()) }, { width: W, height: H }), LEFT!.cover)).toBe(0);
});

it('hands nothing out that is called like a kept thing, and leaves what a program kept itself as `refused`', async () => {
  const shelf = new KeptShelf(new LinesLeft()), end = await takeRoad(onShelf([`keep('refused', 7); return photo.find('the jar', [50, 50, 150, 190]).${WHITE};`, `return found[1].${WHITE};`], shelf, { things: () => Promise.resolve(finds()), task: { words: 'x', about: 'a.jpg: photo', pictures: 1, inLines: true }, pictures: [{ jpeg: new Uint8Array(1), width: 80, height: 60 }] }));
  expect(end.outcome.results.map(({ name }) => name)).toEqual(['a-new.png']);
  expect([shelf.values.get('refused'), shelf.pictures.has('found1'), shelf.pictures.has('result')]).toEqual([7, true, true]);
});

it('counts what a kept thing was made with as the work of the program that goes on from it', async () => {
  const shelf = new KeptShelf(new LinesLeft()), cuts: CutOut = ({ photo: of }) => Promise.resolve({ ok: true, usd: 0, said: 'cut', made: { ...blue(of), foot: LEFT!.box.bottom, cutOff: [], exact: false } });
  let looks = 0;
  const ask = vi.fn((question: { readonly page: string; readonly words: string }) => {
    if (question.page === WALK_PAGE) looks += 1;
    const isBad = looks === 1, fine = { see: 'x', ok: true }, count = Number(/(\d+) close-up/u.exec(question.words)?.[1] ?? 0);
    return Promise.resolve({ usd: 0, ms: 1, text: JSON.stringify(question.page === WALK_PAGE ? { asked: [isBad ? { what: 'the light', see: 'it is too dark', ok: false } : fine], stands: [], whole: [fine], first: fine } : { close: Array.from({ length: count }, () => fine) }) });
  });
  const job = onShelf([`return photo.find('the jar', [50, 50, 150, 190]).${WHITE};`, "return kept('result').light(0.2);"], shelf, { cutOut: vi.fn(cuts), ports: { ask, cutout: vi.fn() } as never }), end = await takeRoad(job);
  expect(String(job.write.mock.calls[1]?.[0])).toContain("kept('result')");
  expect([end.program, end.used?.map(({ tool }) => tool), looks]).toEqual(["return kept('result').light(0.2);", ['cutOut'], 2]);
});

it('hands recipes and the note into the box alone, tells the writer what was learned, and hands out what a program declared as no thing on the shelf and no result', async () => {
  const shelf = new KeptShelf(new LinesLeft()), note = { project: 'mugs', same: '', stay: '', learned: { badge: 'top right' } }, given = { recipes: { white: { program: '(photo) => photo', knobs: {}, front: 4 } }, project: { note, groups: [] } };
  const value = (name: string, of: unknown): ProgramBoxResult => ({ kind: 'file', name: outName(name, 1, 'json'), bytes: new TextEncoder().encode(JSON.stringify({ is: 'value', value: of })) });
  const read: string[] = [], run: RoadJob['run'] = (_program, _tools, kept) => {
    for (const name of recipeFiles(given).names) if (kept!.names.includes(name) && kept!.read(name)) read.push(name);
    const results = [value(`${RECIPE_KEPT}gray`, { program: 'p' }), value(`${LEARNED_KEPT}ground`, '#eee'), value('n', 3), { kind: 'file', name: 'list.csv', bytes: new Uint8Array(1) } satisfies ProgramBoxResult];
    for (const one of results) kept!.onResult!(one);
    return Promise.resolve({ results, printed: '', answer: { did: 'done', say: 'Done.', value: null } });
  };
  const job = { ...road(run, { shelf, recipes: { files: recipeFiles(given), told: learnedTold(note), declaredIn }, front: 4 }), write: vi.fn<RoadJob['write']>(() => Promise.resolve(js('x'))) }, end = await takeRoad(job);
  expect(read).toEqual(recipeFiles(given).names);
  expect(String(job.write.mock.calls[0]![0])).toContain('- badge: "top right"');
  expect([[...end.declared!.recipes], [...end.declared!.learned], [...shelf.values.keys()], end.outcome.results.map(({ name }) => name)]).toEqual([[['gray', { program: 'p' }]], [['ground', '#eee']], ['n'], ['list.csv']]);
});
