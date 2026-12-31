import { describe, expect, it, vi } from 'vitest';

import { scaled } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Talk } from '@/lib/automation/askDesk/talk';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { EYE_PAGE } from '@/lib/automation/projectGist/eye';
import { GLANCE_PAGE } from '@/lib/automation/projectGist/glance';
import { LINE_PAGE } from '@/lib/automation/projectGist/line';

import { onceForAll, type OnceHands } from './onceForAll';
import type { RunOne, SetEvent } from './types';

const SIDE = 90, names = Array.from({ length: 8 }, (_, n) => `${n.toString()}.jpg`), isIn = (p: number): boolean => { const x = p % SIDE, y = Math.floor(p / SIDE); return x > 30 && x < 60 && y > 25 && y < 70; };
/** A red block with stripes on a ground. */
const block = (ground: readonly [number, number, number]): Pixels => { const data = new Uint8ClampedArray(SIDE * SIDE * 4); for (let p = 0; p < SIDE * SIDE; p += 1) data.set(isIn(p) ? [190 + (p % 7) * 5, 40, 40, 255] : [...ground, 255], p * 4); return { width: SIDE, height: SIDE, data }; };
const LINE = "photo.find('the block', own.box).ground('#e6dccb')", BETTER = "photo.find('the block without its stand', own.box).ground('#e6dccb')";
interface How { readonly eye?: string; /** What is wrong with the result of this photo by this program. */ readonly wrong?: (name: string, program: string) => string; /** Looked at small, nobody can tell. */ readonly unclear?: string }
/** Eight photos on two grounds, with somebody who sorts them, writes lines and looks. */
function shop({ eye = '{"project": "blocks", "same": "ground #e6dccb", "stay": "the blocks", "matters": ["ground"], "groups": [{"name": "white", "photos": [1, 2, 3, 4], "work": "a new ground"}, {"name": "gray", "photos": [5, 6, 7, 8], "work": "a new ground"}]}', unclear, wrong = () => '' }: How = {}) {
  const photos = new Map(names.map((name, n) => [name, block(n < 4 ? [250 - n, 250, 250] : [150 - n, 150, 150])])), kept = new Map<string, Pixels>(), records = new Map<string, RunOne>(), programs = new Map<string, unknown>(), madeBy = new Map<string, { readonly name: string; readonly program: string }>(), asked: string[] = [], shown: string[][] = [];
  const ran: { readonly name: string; readonly program: string }[] = [];
  let last = '';
  const run = vi.fn((program: string, [name]: readonly string[]): Promise<ProgramBoxOutcome> => {
    const { data, height, width } = block([230, 220, 203]);
    ran.push({ name: name!, program }); last = program;
    return Promise.resolve({ results: [{ kind: 'picture', name: 'out.png', width, height, quality: null, bytes: new Uint8Array(data.buffer) }], printed: '', answer: { did: 'done', say: 'done', value: null } });
  });
  const talk = vi.fn<Talk>(() => Promise.resolve({ blocks: [{ type: 'tool_use', id: 'c', name: 'finish', input: { pictures: [], say: 'It cannot be done.', open: '' } }], usd: 0.1, ms: 1, isCut: false }));
  /** Who looks sees the pictures: here the one who made them says which they are. */
  let pairs: string[] = [];
  const known = new Set<string>();
  const ask = vi.fn(({ model, page, words }: { readonly model: string; readonly page: string; readonly words: string }) => {
    const what = page === EYE_PAGE ? 'eye' : page.endsWith(LINE_PAGE) ? 'line' : page === GLANCE_PAGE ? 'look' : 'other';
    asked.push(`${what} ${model}`);
    if (what === 'look' && words.includes('1 pair, large')) { const why = wrong(unclear!, LINE); return Promise.resolve({ text: JSON.stringify({ pairs: [{ n: 1, is: why ? 'wrong' : 'right', why }] }), usd: 0, ms: 1 }); }
    if (what === 'look') { const count = Number(/(\d+) pairs/u.exec(words)![1]), some = pairs.splice(0, count); shown.push(some); return Promise.resolve({ text: JSON.stringify({ pairs: some.map((id, n) => { const { name, program } = madeBy.get(id)!, why = wrong(name, program); return name === unclear ? { n: n + 1, is: 'look', why: 'its left edge' } : why ? { n: n + 1, is: 'wrong', why } : { n: n + 1, is: 'right' }; }) }), usd: 0, ms: 1 }); }
    return Promise.resolve({ text: what === 'eye' ? eye : `\`\`\`js\n${words.includes('Wrong with it') ? BETTER : LINE}\n\`\`\``, usd: 0, ms: 1 });
  });
  const hands: OnceHands = {
    lines: 'the guide', print: (name) => Promise.resolve(`print ${name}`), load: (name) => Promise.resolve(photos.get(name)!), kept: (name) => Promise.resolve(kept.get(name)!),
    small: (one, edge) => { if ('kept' in one && !known.has(one.kept)) { known.add(one.kept); pairs = [...pairs, one.kept]; } return Promise.resolve(scaled('name' in one ? photos.get(one.name)! : kept.get('kept' in one ? one.kept : one.aloneIn)!, edge)); },
    keep: (name, hash, picture) => { const id = `${name} ${hash}`; kept.set(id, picture); madeBy.set(id, { name, program: last }); return Promise.resolve(id); },
    record: { get: (key) => Promise.resolve(records.get(key) ?? null), put: (key, one) => { records.set(key, one); return Promise.resolve(); } },
    program: { get: (key) => Promise.resolve((programs.get(key) ?? null) as never), put: (key, one) => { programs.set(key, one); return Promise.resolve(); } },
    work: { page: 'page', model: 'large', talk, agree: () => Promise.resolve(false), cutOut: vi.fn(), imagine: vi.fn(), ports: { ask, cutout: ({ height, width }: Pixels) => Promise.resolve(Uint8Array.from({ length: width * height }, (_, p) => (width === SIDE && isIn(p) ? 255 : 0))) } as never }, run, atOnce: { photos: 1, desks: 1 },
  };
  return { hands, ran, asked, talk, shown };
}
const go = (hands: OnceHands, signal = new AbortController().signal, tell?: (event: SetEvent) => void) => onceForAll({ words: 'Put them on beige.', files: names, lists: [] }, hands, signal, tell), states = (rows: readonly { readonly name: string; readonly state: string }[]): string[] => rows.map(({ state }) => state);

describe('a set worked out group by group', () => {
  it('asks for one look and one line a group, looks at two pairs a question, and writes no program at the desk', async () => {
    const { asked, hands, ran, shown, talk } = shop(), end = await go(hands);
    expect(states(end.rows)).toEqual(names.map(() => 'good'));
    expect(asked.filter((one) => !one.startsWith('look'))).toEqual(['eye small', 'line small', 'line small']);
    expect(shown.map(({ length }) => length)).toEqual([2, 2, 2, 2]);
    expect(talk).not.toHaveBeenCalled();
    // Each photo brings its own place.
    expect(ran.map(({ name, program }) => program.includes(`"file":"${name}"`) && program.endsWith(LINE))).toEqual(names.map(() => true));
  });

  it('goes on after a stop without asking, making or looking twice', async () => {
    const { asked, hands, ran } = shop(), stop = new AbortController();
    await expect(go(hands, stop.signal, (event) => { if (event.kind === 'made' && event.done === 5) stop.abort(); })).rejects.toThrow();
    const looks = asked.filter((one) => one.startsWith('look')).length, end = await go(hands);
    expect(states(end.rows)).toEqual(names.map(() => 'good'));
    expect(asked.filter((one) => !one.startsWith('look'))).toHaveLength(3);
    expect(asked.filter((one) => one.startsWith('look')).length).toBeLessThanOrEqual(Math.max(4, looks + 3));
    expect(ran.length).toBeLessThanOrEqual(names.length + 1);
    const count = [asked.length, ran.length];
    await go(hands);
    expect([asked.length, ran.length]).toEqual(count);
  });

  it('looks at the set anew where the plan that was kept is damaged', async () => {
    const { asked, hands, ran } = shop();
    await go(hands);
    const get = hands.program.get, count = [asked.length, ran.length], end = await go({ ...hands, program: { ...hands.program, get: async (key) => { const one = await get(key); return one && { ...one, program: one.program.slice(0, 40) }; } } });
    expect(states(end.rows)).toEqual(names.map(() => 'good'));
    // The look and both lines once more; the same lines give the same programs, so nothing is made or looked at twice.
    expect([asked.length, ran.length]).toEqual([count[0]! + 3, count[1]]);
  });

  it('tells the line once where many of a group are wrong, and runs it over these alone', async () => {
    const back = ['4.jpg', '5.jpg', '6.jpg'], { asked, hands, ran, talk } = shop({ wrong: (name, program) => (back.includes(name) && !program.includes(BETTER) ? 'the stand is still there' : '') }), end = await go(hands);
    expect(states(end.rows)).toEqual(names.map(() => 'good'));
    expect(ran.filter(({ program }) => program.endsWith(BETTER)).map(({ name }) => name)).toEqual(back);
    expect(asked.filter((one) => one.startsWith('line'))).toHaveLength(3);
    expect(talk).not.toHaveBeenCalled();
  });

  it('sends only the one that is wrong to the desk, and names it when it got no better', async () => {
    const { hands, talk } = shop({ wrong: (name) => (name === '2.jpg' ? 'its foot is gone' : '') }), again: string[] = [], end = await go(hands, undefined, (event) => { if (event.kind === 'again') again.push(event.name); });
    expect(again).toEqual(['2.jpg']);
    expect(talk).toHaveBeenCalled();
    expect(end.rows.filter(({ state }) => state !== 'good').map(({ kept, name, state, why }) => [name, state, why, kept !== null])).toEqual([['2.jpg', 'check', 'Its foot is gone', true]]);
  });

  it('looks once more, large, where somebody cannot tell, and mends only what is wrong then', async () => {
    const right = shop({ unclear: '3.jpg' }), wrong = shop({ unclear: '3.jpg', wrong: (name) => (name === '3.jpg' ? 'its left edge is torn' : '') });
    expect(states((await go(right.hands)).rows)).toEqual(names.map(() => 'good'));
    expect(right.asked.filter((one) => one.startsWith('look'))).toHaveLength(5);
    expect(right.talk).not.toHaveBeenCalled();
    expect((await go(wrong.hands)).rows.filter(({ state }) => state !== 'good').map(({ name, why }) => [name, why])).toEqual([['3.jpg', 'Its left edge is torn']]);
  });

  it('leaves a photo alone of which the wish asks nothing', async () => {
    const { hands, ran } = shop({ eye: '{"matters": ["ground"], "groups": [{"name": "white", "photos": [1, 2, 3, 4], "work": "a new ground"}, {"name": "gray", "photos": [5, 6, 7, 8], "work": ""}]}' }), end = await go(hands);
    expect(end.rows.filter(({ state }) => state === 'alone').map(({ kept, why }) => [kept, why])).toEqual(Array.from({ length: 4 }, () => [null, 'your words ask nothing of it']));
    expect(ran).toHaveLength(4);
  });

  it('goes the way of before when the look says nothing that can be read', async () => {
    const { hands, talk } = shop({ eye: 'I cannot say.' });
    await expect(go(hands)).rejects.toThrow();
    expect(talk).toHaveBeenCalled();
  });
});
