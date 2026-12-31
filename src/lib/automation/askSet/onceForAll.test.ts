import { describe, expect, it, vi } from 'vitest';

import { scaled } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { mended } from '@/lib/automation/askDesk/forAll';
import type { Talk } from '@/lib/automation/askDesk/talk';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { inShort, onceForAll, verdictsIn, type OnceHands } from './onceForAll';
import { photosSheet } from './sheets';
import type { RunOne } from './types';
import { oddOnesIn, unlikeOf } from './unlike';

const plain = (color: readonly [number, number, number], size = 60): Pixels => { const data = new Uint8ClampedArray(size * size * 4); for (let p = 0; p < data.length; p += 4) { const x = (p / 4) % size, y = Math.floor(p / 4 / size), inside = [x, y].every((at) => at > size / 3 && at < size / 1.5); data.set(inside ? [200, 40, 40, 255] : [...color, 255], p); } return { width: size, height: size, data }; };
const names = Array.from({ length: 10 }, (_, n) => `${n.toString()}.jpg`), GOOD = 'the program', MENDED = 'the mended program';
/** As who looks answers: every pair, and what is wrong with it. */
const said = (count: number, wrong: Readonly<Record<number, string>> = {}): string => JSON.stringify({ pairs: Array.from({ length: count }, (_, n) => ({ n: n + 1, was: 'a stand', now: 'plain ground', back: wrong[n + 1] ?? '' })) });
/** A shop with ten photos; its program makes the ground gray, and who looks sends back what `back` says. */
function shop({ back = (count) => said(count), fails = () => false }: { back?: (count: number) => string | null; fails?: (name: string) => boolean } = {}) {
  const photos = new Map(names.map((name, n) => [name, plain([20 * n, 120, 240 - 20 * n])])), kept = new Map<string, Pixels>(), records = new Map<string, RunOne>(), programs = new Map<string, unknown>();
  const edges: number[] = [];
  let looks = 0, writes = 0, sets = 0;
  const run = vi.fn((_program: string, files: readonly string[]): Promise<ProgramBoxOutcome> => {
    const [name] = files;
    if (fails(name!)) return Promise.reject(new ProgramBoxError('program', 'nothing found', 3));
    const { data, height, width } = plain([222, 222, 222]);
    return Promise.resolve({ results: [{ kind: 'picture', name: 'out.png', width, height, quality: null, bytes: new Uint8Array(data.buffer) }], printed: '', answer: { did: 'done', say: 'done', value: { sure: true, why: '' } } });
  });
  const talk: Talk = ({ tools, turns }) => {
    if (!tools.length) return Promise.resolve({ blocks: [{ type: 'text', text: '{"back": []}' }], usd: 0, ms: 1, isCut: false });
    const isSet = tools.some(({ name }) => name === 'forAll');
    writes += 1;
    if (isSet && turns.length === 1) sets += 1;
    return Promise.resolve({ blocks: isSet && turns.length === 1 ? [{ type: 'tool_use', id: 'a', name: 'forAll', input: { program: sets > 1 ? MENDED : GOOD, note: 'gray' } }] : isSet ? [{ type: 'tool_use', id: 'b', name: 'finish', input: { pictures: [], say: 'both', open: '' } }] : [{ type: 'tool_use', id: 'c', name: 'finish', input: { pictures: [], say: 'It cannot be done.', open: '' } }], usd: 0.1, ms: 1, isCut: false });
  };
  const ask = vi.fn(({ pictures, words }: { readonly pictures: readonly Pixels[]; readonly words: string }) => { edges.push(...pictures.flatMap(({ height, width }) => [width, height])); looks += 1; const answer = back(Number(/(\d+) pairs? in all/u.exec(words)?.[1])); return answer === null ? Promise.reject(new NoAnswer('no')) : Promise.resolve({ text: answer, usd: 0.01, ms: 1 }); });
  const hands: OnceHands = {
    print: (name) => Promise.resolve(`print ${name}`), load: (name) => Promise.resolve(photos.get(name)!), kept: (name) => Promise.resolve(kept.get(name)!),
    small: (one, edge) => Promise.resolve(scaled('name' in one ? photos.get(one.name)! : kept.get('kept' in one ? one.kept : one.aloneIn)!, edge)),
    keep: (name, hash, picture) => { kept.set(`${name} ${hash}`, picture); return Promise.resolve(`${name} ${hash}`); },
    record: { get: (key) => Promise.resolve(records.get(key) ?? null), put: (key, one) => { records.set(key, one); return Promise.resolve(); } },
    program: { get: (key) => Promise.resolve((programs.get(key) ?? null) as never), put: (key, one) => { programs.set(key, one); return Promise.resolve(); } },
    work: { page: 'page', model: 'large', talk, agree: () => Promise.resolve(false), cutOut: vi.fn(), imagine: vi.fn(), ports: { ask, cutout: vi.fn() } as never }, run, atOnce: { photos: 2, desks: 2 },
  };
  return { hands, run, edges, counts: () => ({ looks, writes }) };
}
const job = { words: 'put them on gray', files: names, lists: [] }, go = (hands: OnceHands, signal = new AbortController().signal, tell?: Parameters<typeof onceForAll>[3]) => onceForAll(job, hands, signal, tell);

describe('a wish worked out once for many photos', () => {
  it('runs every program of a set in the front its desk speaks, and what one front made is not taken for the other', async () => {
    const { counts, hands, run } = shop(), ranIn = (): Set<unknown> => new Set(run.mock.calls.map((call) => (call as readonly unknown[])[4])), pages: string[] = [];
    const at = (front?: 4): OnceHands => ({ ...hands, work: { ...hands.work, ...(front ? { front } : {}), talk: (ask, signal) => { pages.push(ask.page); return hands.work.talk(ask, signal); } } });
    await go(at());
    expect([ranIn(), pages.some((page) => page.includes('`savePicture(out'))]).toEqual([new Set([undefined]), true]);
    const { writes } = counts();
    run.mockClear();
    pages.length = 0;
    expect((await go(at(4))).rows.map(({ state }) => state)).toEqual(names.map(() => 'good'));
    expect([ranIn(), counts().writes > writes, pages.some((page) => page.includes('`savePicture(out'))]).toEqual([new Set([4]), true, false]);
  });

  it('loses no photo, and after a stop makes and writes nothing twice', async () => {
    const { counts, hands, run } = shop(), stop = new AbortController();
    await expect(go(hands, stop.signal, (event) => { if (event.kind === 'made' && event.done === 5) stop.abort(); })).rejects.toThrow();
    const { writes } = counts(), end = await go(hands);
    expect(end.rows.map(({ name, state }) => `${name} ${state}`)).toEqual(names.map((name) => `${name} good`));
    expect(counts().writes).toBe(writes);
    // Two were tried by the writer, ten made for the set, and none of these again.
    expect(run.mock.calls.length).toBeLessThanOrEqual(2 + names.length + 1);
  });

  it('shows its sheets no larger than a question takes, however many photos there are', async () => {
    const { edges, hands } = shop();
    await go(hands);
    for (const count of [9, 20, 50, 64]) { const { height, width } = photosSheet(Array.from({ length: count }, () => plain([9, 9, 9], 300))); edges.push(width, height); }
    expect(edges.length).toBeGreaterThan(8);
    expect(Math.max(...edges)).toBeLessThanOrEqual(1000);
  });

  it('calls nothing right that nobody has looked at', async () => {
    const { hands } = shop({ back: () => null }), end = await go(hands);
    expect(new Set(end.rows.map(({ state }) => state))).toEqual(new Set(['check']));
  });

  it('has the program written by the large model, gives one photo that came back to the small one first, and never asks the strongest', async () => {
    const { hands } = shop({ back: (count) => said(count, { 2: 'the stand is still there' }) }), who: string[] = [], { talk } = hands.work;
    await go({ ...hands, work: { ...hands.work, talk: (ask, signal) => { if (ask.tools.length) who.push(`${ask.tools.some(({ name }) => name === 'forAll') ? 'set' : 'photo'} ${ask.model}`); return talk(ask, signal); } } });
    expect(new Set(who.filter((one) => one.startsWith('set')))).toEqual(new Set(['set large']));
    expect(who.find((one) => one.startsWith('photo'))).toBe('photo small');
    expect(who.join()).not.toContain('lead');
  });
  it('keeps the first result, to be looked at, where a photo that was sent back got no better', async () => {
    const { hands } = shop({ back: (count) => said(count, { [count]: 'a rim' }) }), end = await go(hands), check = end.rows.filter(({ state }) => state === 'check');
    expect(check.map(({ why }) => why)).toEqual(['A rim', 'A rim']);
    expect(check.every(({ kept }) => kept !== null)).toBe(true);
  });

  it('mends the program once for many that were sent back, runs it over these alone, and goes on after a stop without writing it again', async () => {
    let asked = 0;
    const { counts, hands, run } = shop({ back: (count) => (count === 8 && (asked += 1) === 1 ? said(count, { 1: 'a rim', 2: 'a rim', 3: 'a rim', 5: 'a rim' }) : said(count)) }), again: string[] = [], end = await go(hands, undefined, (event) => { if (event.kind === 'again') again.push(event.name); });
    expect(end.rows.every(({ state }) => state === 'good')).toBe(true);
    expect(again).toHaveLength(4);
    const over = run.mock.calls.filter(([program]) => program === MENDED).map(([, [name]]) => name!);
    expect([...new Set(over)].sort()).toEqual([...again].sort());
    const { writes } = counts(), runs = run.mock.calls.length;
    asked = 0;
    expect((await go(hands)).rows.every(({ state }) => state === 'good')).toBe(true);
    expect([counts().writes, run.mock.calls.length]).toEqual([writes, runs]);
  });

  it('leaves a photo alone that the program cannot do, and does the others', async () => {
    const { hands } = shop(), { two } = unlikeOf(await Promise.all(names.map(async (name) => ({ name, small: await hands.small({ name }, 640) })))), bad = names.find((name) => !two.includes(name))!;
    const { hands: harder } = shop({ fails: (name) => name === bad }), end = await go(harder);
    expect(end.rows.filter(({ state }) => state !== 'good').map(({ kept, name, state }) => [name, state, kept])).toEqual([[bad, 'alone', null]]);
  });

  it('takes no words for a yes, and a pair that was passed over for one nobody has looked at', async () => {
    expect(verdictsIn(`Here: ${said(2, { 2: 'a rim' })}`, 8)).toEqual(new Map([[1, ''], [2, 'a rim']]));
    expect(verdictsIn('{"pairs": [{"n": 9, "back": ""}, {"n": 1}]}', 8).size).toBe(0);
    expect(verdictsIn('All are fine.', 8).size).toBe(0);
    const { hands } = shop({ back: (count) => said(count - 1) });
    expect((await go(hands)).rows.filter(({ state }) => state === 'check')).toHaveLength(2);
  });

  it('says on a tile what is to be looked at, in whole sentences', () => {
    expect(inShort(['The foot was traced by hand. Look at it.', `${'x'.repeat(150)}.`])).toBe('The foot was traced by hand. Look at it.');
    expect(inShort(['word '.repeat(60)])).toMatch(/word …$/u);
    expect(inShort([])).toBe('');
  });

  it('takes the lines that change in place of the whole program, all of them or none', () => {
    expect(mended('a = 1; b = 2;', [{ old: 'a = 1', new: 'a = $&' }, { old: 'b = 2', new: 'b = 4' }])).toEqual({ program: 'a = $&; b = 4;' });
    expect(mended('a = 1; b = 1;', [{ old: ' = 1', new: ' = 3' }])).toMatchObject({ wrong: expect.stringContaining('more than once') as string });
    expect(mended('a = 1;', [{ old: 'a = 1', new: 'a = 3' }, { old: 'c', new: 'd' }])).toMatchObject({ wrong: expect.stringContaining('nowhere') as string });
  });

  it('names the one of another shape, but not where each keeps the shape of its photo or a pixel is missing', () => {
    const of = (width: number, height: number): Pixels => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(222) }), square = { width: 60, height: 60 }, long = { width: 60, height: 80 };
    const with4 = (one: Pixels, own: { width: number; height: number }, others = square): string[] => [...oddOnesIn(names.map((name, n) => (n === 4 ? { name, own, small: one } : { name, own: others, small: of(60, 60) }))).keys()];
    expect(with4(of(60, 80), long)).toEqual([]);
    expect(with4(of(60, 80), square)).toEqual(['4.jpg']);
    expect(with4(of(60, 80), long, long)).toEqual(['4.jpg']);
    expect(with4(of(640, 639), square)).toEqual([]);
  });

  it('names the one whose ground is not the one of the others', () => {
    const all = names.map((name, n) => ({ name, own: { width: 60, height: 60 }, small: plain(n === 4 ? [180, 170, 150] : [222, 222, 221]) }));
    expect([...oddOnesIn(all).keys()]).toEqual(['4.jpg']);
    expect(oddOnesIn(names.map((name, n) => ({ name, own: { width: 60, height: 60 }, small: plain([25 * n, 90, 90]) }))).size).toBe(0);
  });
});
