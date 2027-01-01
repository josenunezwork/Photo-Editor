import { describe, expect, it, vi } from 'vitest';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { nameOfOut, outName } from '@/lib/automation/programBox/keptNames';
import { ProgramBoxError, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { notAsNamed } from './asNamed';
import { LATER_PAGE } from './better';
import { CLOSE_PAGE } from './closeLook';
import type { DeskFiles } from './desk';
import { SEARCH_BROKE } from './searched';
import { takeDesk, type DeskTask } from './takeDesk';
import { LEFT_PICTURES, MOST_PICTURES, withoutOld, type Block, type Turn } from './talk';
import { besideFirst } from './tries';
import { loneIn } from '@/lib/automation/askRoad/photosOf';

const flat = (level: number, spot = 0): Pixels => { const data = new Uint8ClampedArray(40 * 30 * 4).fill(255); for (let at = 0; at < data.length; at += 4) { const is = at / 4 % 40 < 10 ? spot || level : level; data[at] = is; data[at + 1] = is; data[at + 2] = is; } return { width: 40, height: 30, data }; };
const picture = (name: string, n: number, one: Pixels): ProgramBoxResult[] => [
  { kind: 'file', name: outName(name, n, 'json'), bytes: new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0 } })) },
  { kind: 'picture', name: outName(name, n, 'png'), width: one.width, height: one.height, quality: null, bytes: new Uint8Array(one.data) },
];
const call = (name: string, input: unknown): Block[] => [{ type: 'tool_use', id: `call-${name}`, name, input }];
const good = '{"asked":[{"ok":true,"see":"it"}],"stands":[],"whole":[],"first":[],"close":[]}';

function task(script: readonly Block[][], run: (text: string, desk: DeskFiles) => void, limits = { usd: 1, ms: 60_000 }, price = 0.01, onMend?: (desk: DeskFiles) => void): { readonly task: DeskTask; readonly heard: Turn[][] } {
  const heard: Turn[][] = [], left = [...script];
  return { heard, task: {
    wish: 'Make it darker', files: ['a.jpg'], lists: '', page: 'page', model: 'small', memory: newMemory(), signal: new AbortController().signal, limits,
    photo: () => Promise.resolve(flat(200, 90)), cutOut: vi.fn(), imagine: vi.fn(), agree: () => Promise.resolve(false),
    ports: { cutout: vi.fn(), ask: () => Promise.resolve({ text: good, usd: 0, ms: 1 }) },
    eyes: { compare: () => Promise.resolve([{ before: 0, given: null, known: '' }]), over: ({ one }) => Promise.resolve({ looked: { name: one.name, doubts: [], close: { places: [], isPair: false, ground: null } }, now: null }), gain: () => Promise.resolve(0) },
    run: (text, _tools, desk) => { if (text.includes('mendedThere(')) onMend?.(desk); else run(bare(text), desk); return Promise.resolve({ results: [], answer: null, printed: '' }); },
    talk: ({ turns }) => { heard.push([...turns]); return Promise.resolve({ blocks: left.shift() ?? [], usd: price, ms: 1, isCut: false }); },
  } };
}
/** What the desk puts around a program, so that what it hands back is kept, taken off again. */
const bare = (text: string): string => /^await handedBack\(await \(async \(\) => \{([^]*)\n\}\)\(\)\);$/u.exec(text)?.[1] ?? text;
const wordsOf = (turn: Turn | undefined): string => (turn?.by === 'desk' ? [...turn.replies.flatMap(({ said }) => said), ...turn.said].map((one) => (one.is === 'words' ? one.text : '[picture]')).join('\n') : '');
const done = { pictures: [{ kept: 'result', as: 'a.jpg' }], say: 'It is darker.' };

describe('the desk', () => {
  it('keeps what a program saved before its mistake, and hands it to the next one', async () => {
    const given: string[][] = [], { heard, task: one } = task([call('run', { program: 'first' }), call('run', { program: 'second', look: [{ of: 'result' }] }), call('finish', done)], (text, desk) => {
      given.push([...desk.names]);
      if (text === 'first') { for (const result of picture('half', 1, flat(120, 60))) desk.onResult(result); throw new ProgramBoxError('program', 'ReferenceError: x is not defined', 3); }
      expect(desk.read('~kept/half.png')).toMatchObject({ width: 40, height: 30 });
      for (const result of picture('result', 1, flat(150, 60))) desk.onResult(result);
    });
    const end = await takeDesk(one);
    expect(wordsOf(heard[1]!.at(-1))).toMatch(/in line 3: ReferenceError[^]*Kept before that: half/u);
    expect(given[1]).toContain('~kept/half.png');
    expect(end.outcome.answer?.did).toBe('done');
    expect(end.outcome.results.map(({ name }) => name)).toEqual(['a-new.jpg']);
  });
  it('says in its first words that the search of the photo broke off, and nothing of it where nothing was found', async () => {
    const first = async (things: () => Promise<[]>): Promise<string> => { const { heard, task: one } = task([call('ask', { question: 'How dark?' })], () => undefined); await takeDesk({ ...one, things }); return wordsOf(heard[0]![0]); };
    expect(await first(() => Promise.reject(new Error('Invalid typed array length: -7215')))).toContain(SEARCH_BROKE);
    expect(await first(() => Promise.resolve([]))).not.toContain(SEARCH_BROKE);
  });
  it('calls the fourth try of one photo as its photo, whether the desk names it so or not at all', async () => {
    for (const pictures of [[{ kept: 'result4', as: 'result4.jpg' }], ['result4']]) {
      const { task: one } = task([call('run', { program: 'x', look: [{ of: 'result4' }] }), call('finish', { ...done, pictures })], (_text, desk) => { for (const result of picture('result4', 1, flat(120, 60))) desk.onResult(result); });
      expect((await takeDesk(one)).outcome.results.map(({ name }) => name)).toEqual(['a-new.jpg']);
    }
  });
  it('hands nothing over that nobody has looked at, and nothing that is the photo as it was', async () => {
    const { heard, task: one } = task([call('run', { program: 'x' }), call('finish', { ...done, pictures: [{ kept: 'state', as: 'a.jpg' }] }), call('look', { views: [{ of: 'state' }] }), call('finish', { ...done, pictures: [{ kept: 'state', as: 'a.jpg' }] }), call('ask', { question: 'How dark?' })], (_text, desk) => { for (const result of picture('state', 1, flat(200, 90))) desk.onResult(result); });
    const end = await takeDesk(one);
    expect(wordsOf(heard[2]!.at(-1))).toContain('nobody has looked at state');
    expect(wordsOf(heard[4]!.at(-1))).toContain('nothing a person sees was changed');
    expect(end.outcome.answer).toMatchObject({ did: 'ask', say: 'How dark?' });
  });
  it('checks and hands over a result in the same step that made it, and sends it back with what was found', async () => {
    const says = ['{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}'], freshEye: DeskTask['freshEye'] = () => Promise.resolve({ text: says.shift() ?? '{"faults":[]}', usd: 0 });
    let level = 150;
    const { heard, task: one } = task([call('run', { program: 'x', done: 'It is darker.' }), call('run', { program: 'y', done: 'It is darker now.' })], (_text, desk) => { for (const result of picture('result', 1, flat(level -= 20, 40))) desk.onResult(result); });
    const end = await takeDesk({ ...one, isCompared: false, freshEye });
    expect(heard).toHaveLength(2);
    expect(wordsOf(heard[1]!.at(-1))).toMatch(/Kept: result[^]*A rim/u);
    expect(end.outcome.answer?.say).toBe('It is darker now.');
    expect(end.outcome.results).toHaveLength(1);
  });

  it('does not hand over in one step what nobody could look at', async () => {
    const { heard, task: one } = task([call('run', { program: 'x', done: 'Done.' }), call('finish', done)], (_text, desk) => { for (const result of picture('result', 1, flat(120, 40))) desk.onResult(result); });
    await takeDesk({ ...one, freshEye: () => Promise.reject(new NoAnswer('nobody')) });
    expect(wordsOf(heard[1]!.at(-1))).toContain('Look at it yourself');
  });

  it('puts changed lines into the program before, and says how long that is when they do not fit', async () => {
    const ran: string[] = [], { heard, task: one } = task([call('run', { program: 'one\ntwo\nthree' }), call('run', { program: 'TWO', lines: [2, 2] }), call('run', { program: 'x', lines: [7, 9] }), call('finish', { pictures: [], say: 'No.' })], (text) => { ran.push(text); });
    await takeDesk(one);
    expect(ran).toEqual(['one\ntwo\nthree', 'one\nTWO\nthree']);
    expect(wordsOf(heard[3]!.at(-1))).toContain('has 3 lines');
  });

  const isThere = '{"places":[{"place":1,"shows":"a rim","there":true,"plain":true}]}', notThere = '{"places":[{"place":1,"shows":"foam, as in the photo","there":false,"plain":false}]}';
  it('drops what an eye named and nobody finds there from close by: no round, and no mark for the person', async () => {
    const { heard, task: one } = task([call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done)], (_text, desk) => { for (const result of picture('result', 1, flat(130, 40))) desk.onResult(result); });
    const end = await takeDesk({ ...one, isCompared: false, freshEye: (page) => Promise.resolve({ text: page === CLOSE_PAGE ? notThere : '{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}', usd: 0 }) });
    expect([heard.length, end.looks[0]!.doubts]).toEqual([2, []]);
  });
  it('mends a small fault once, looks only there again when nothing else changed, and then names what is left', async () => {
    const again = [call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done)], pages: string[] = [];
    // Large enough that the place is a small part of it.
    const wide = (tone: number): Pixels => ({ width: 600, height: 600, data: new Uint8ClampedArray(600 * 600 * 4).map((_, n) => (n % 4 === 3 ? 255 : (n >> 2) % 600 < 150 ? 40 : tone)) });
    let turn = 0;
    const { heard, task: one } = task([...again, ...again, ...again], (_text, desk) => { const made = wide(130); made.data[0] = 100 + (turn += 1); for (const result of picture('result', 1, made)) desk.onResult(result); });
    const end = await takeDesk({ ...one, onStands: () => {}, freshEye: (page) => { pages.push(page === CLOSE_PAGE ? 'close' : page === LATER_PAGE ? 'later' : 'eye'); return Promise.resolve({ text: page === CLOSE_PAGE ? isThere : '{"faults":[{"piece":1,"at":[0,0,30,30],"why":"A rim"}]}', usd: 0 }); } });
    expect(pages).toEqual(['eye', 'eye', 'close', 'close']);
    expect([heard.length, end.looks[0]!.doubts!.map(({ why }) => why)]).toEqual([4, ['A rim']]);
  });
  it('has code mend a small fault first, on a copy: that goes out when it is clean from close by, and else the one who made it mends it', async () => {
    const wide = (tone: number, spot: number): Pixels => { const data = new Uint8ClampedArray(600 * 600 * 4).map((_, n) => (n % 4 === 3 ? 255 : (n >> 2) % 600 < 150 ? 40 : tone)); data[0] = spot; return { width: 600, height: 600, data }; };
    const tryIt = async (closes: string[]): Promise<{ readonly turns: number; readonly spot: number | undefined; readonly whys: readonly string[]; readonly told: string }> => {
      const steps = [call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done)], { heard, task: one } = task([...steps, ...steps], (_text, desk) => { for (const result of picture('result', 1, wide(130, 101))) desk.onResult(result); }, undefined, undefined, (desk) => { for (const result of picture('mended-here', 1, wide(130, 77))) desk.onResult(result); });
      const end = await takeDesk({ ...one, photo: () => Promise.resolve(wide(200, 200)), isCompared: false, onStands: () => {}, freshEye: (page) => Promise.resolve({ text: page === CLOSE_PAGE ? closes.shift() ?? notThere : '{"faults":[{"piece":1,"at":[0,0,30,30],"why":"A rim"}]}', usd: 0 }), eyes: { ...one.eyes!, compare: () => Promise.resolve([{ before: 0, given: null, known: '' }]) } });
      return { turns: heard.length, spot: (end.outcome.results[0] as { readonly bytes: Uint8Array }).bytes[0], whys: end.looks[0]!.doubts!.map(({ why }) => why), told: wordsOf(heard[2]?.at(-1)) };
    };
    expect(await tryIt([isThere, notThere])).toMatchObject({ turns: 2, spot: 77, whys: [] });
    const back = await tryIt([isThere, isThere]);
    expect(back).toMatchObject({ turns: 4, spot: 101 });
    expect(back.told).toContain('A rim');
  });
  it('asks both models at once, and sends back what either finds', async () => {
    const asked: string[] = [], wick = '{"faults":[{"piece":1,"at":[0,0,500,500],"why":"The wick is red"}]}', says = ['{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}', '{"faults":[]}', '{"faults":[]}', wick, '{"faults":[]}', '{"faults":[]}'];
    let level = 150;
    const again = [call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done)], { heard, task: one } = task([...again, ...again, ...again], (_text, desk) => { for (const result of picture('result', 1, flat(level -= 20, 40))) desk.onResult(result); });
    const end = await takeDesk({ ...one, isCompared: false, freshEye: (page, _said, size) => { asked.push(page === CLOSE_PAGE ? 'close' : size); return Promise.resolve({ text: page === CLOSE_PAGE ? isThere : says.shift()!, usd: 0 }); } });
    expect(asked).toEqual(['small', 'large', 'close', 'small', 'large', 'close', 'small', 'large']);
    expect(wordsOf(heard[2]!.at(-1))).toContain('A rim');
    expect(wordsOf(heard[4]!.at(-1))).toContain('The wick is red');
    // Looked at and clean is another thing than not looked at.
    expect(end.looks).toMatchObject([{ name: 'a-new.jpg', doubts: [] }]);
  });
  it('gives the best state, and says so, when the money is used up', async () => {
    const more = Array.from({ length: 9 }, () => call('run', { program: 'x' })), { task: one } = task(more, (_text, desk) => { for (const result of picture('result', 1, flat(120, 60))) desk.onResult(result); }, { usd: 0.05, ms: 60_000 });
    const end = await takeDesk(one);
    expect(end).toMatchObject({ isCutOff: true, turns: 6 });
    expect(end.outcome.results).toHaveLength(1);
    expect(end).toMatchObject({ isUnseen: true, looks: [{ doubts: null }] });
    expect(end.doubts.join()).toContain('before it was finished');
  });
  const kept = (name: string, level: number) => (_text: string, desk: DeskFiles): void => { for (const result of picture(name, 1, flat(level, 40))) desk.onResult(result); };
  it('keeps the state that stands when a later one is not called better, says so, and lets one that did what was missing pass', async () => {
    let level = 150;
    const again = [call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done)], spoil = (faults: string[]) => {
      const { heard, task: one } = task([...again, ...again, call('finish', { ...done, say: 'It stays so.' })], (_text, desk) => { for (const result of picture('result', 1, flat(level -= 20, 40))) desk.onResult(result); });
      return { heard, end: takeDesk({ ...one, freshEye: (page) => Promise.resolve({ text: page === LATER_PAGE ? '{"A":"dull","B":"dull","better":"same"}' : faults.shift() ?? '{"faults":[]}', usd: 0 }) }) };
    };
    const small = spoil(['{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}']), end = await small.end;
    expect(wordsOf(small.heard[4]!.at(-1))).toContain('would keep that one');
    // The first one, 130 dark, and not the later one.
    expect((end.outcome.results[0] as { readonly bytes: Uint8Array }).bytes[60]).toBe(130);
    level = 150;
    const missed = await spoil(['{"faults":[{"piece":1,"at":[0,0,500,500],"why":"Not done","missed":true}]}']).end;
    expect((missed.outcome.results[0] as { readonly bytes: Uint8Array }).bytes[60]).toBe(110);
  });
  it('lays the better state back under a name of its own, and ends with it, looked at by nobody again, when it is handed in', async () => {
    let level = 150, looks = 0, looksBefore = -1;
    const again = [call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done)], read: number[] = [];
    const { heard, task: one } = task([...again, ...again, call('run', { program: 'back' }), call('finish', { pictures: [{ kept: 'handed1' }], say: 'The first one is the best.' })], (text, desk) => {
      if (text === 'back') { looksBefore = looks; for (const name of ['handed1', 'result']) read.push((desk.read(`~kept/${name}.png`) as { readonly data: Uint8Array }).data[60]!); return; }
      for (const result of picture('result', 1, flat(level -= 20, 40))) desk.onResult(result);
    });
    const end = await takeDesk({ ...one, freshEye: (page) => { looks += 1; return Promise.resolve({ text: page === LATER_PAGE ? '{"A":"dull","B":"dull","better":"same"}' : looks < 3 ? '{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}' : '{"faults":[]}', usd: 0 }); } }), told = wordsOf(heard[4]!.at(-1));
    expect(told).toMatch(/It lies here again as `handed1`[^]*A rim[^]*await kept\('handed1'\)/u);
    expect(told).not.toContain('starting from this state');
    expect(told).not.toContain('that ends the work');
    // The later one still has the name of the first.
    expect(read).toEqual([130, 110]);
    expect((end.outcome.results[0] as { readonly bytes: Uint8Array }).bytes[60]).toBe(130);
    expect(end.outcome.results.map(({ name }) => name)).toEqual(['a-new.jpg']);
    expect(end.outcome.answer?.say).toBe('The first one is the best.');
    expect(looksBefore).toBeGreaterThan(2);
    expect(looks).toBe(looksBefore);
  });
  const shot = (name: string, level: number, desk: DeskFiles, isMask = false): void => { for (const result of picture(name, 1, flat(level, 40))) desk.onResult(result.kind === 'file' && isMask ? { ...result, bytes: new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0, isMask: true } })) } : result); };
  const namesOf = (end: { readonly outcome: { readonly results: readonly { readonly name: string }[] } }): string[] => end.outcome.results.map(({ name }) => name);
  const made = (...looks: string[]): Block[] => call('run', { program: 'x', look: looks.map((of) => ({ of })) });
  const looksOf = (...says: string[]): NonNullable<DeskTask['freshEye']> => () => Promise.resolve({ text: says.shift() ?? '{"faults":[]}', usd: 0 }), aRim = '{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}';
  it('holds a mend against what stands also for the last of three photos and under another ending, and sends one that is worse back', async () => {
    const names = ['a.jpg', 'b.jpg', 'c.jpg'], all = { pictures: names.map((as) => ({ kept: as.slice(0, 1), as })), say: 'All.' }, later: string[] = [];
    const watching: DeskTask['freshEye'] = (page, said) => { if (page === LATER_PAGE) { later.push(said.map((one) => (one.is === 'words' ? one.text : '')).join(' ')); return Promise.resolve({ text: '{"A":"dull","B":"dull","better":"same"}', usd: 0 }); } return Promise.resolve({ text: faults.shift() ?? '{"faults":[]}', usd: 0 }); };
    let faults = ['{"faults":[]}', '{"faults":[]}', '{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}'];
    const show = ({ pictures }: typeof all): Block[] => call('run', { program: 'x', look: pictures.map(({ kept: of }) => ({ of })) }), { heard, task: one } = task([show(all), call('finish', all), call('run', { program: 'y', look: [{ of: 'c' }] }), call('finish', all), call('finish', { ...all, say: 'It stays so.' })], (text, desk) => { for (const name of text === 'x' ? ['a', 'b', 'c'] : ['c']) for (const result of picture(name, 1, flat(text === 'x' ? 130 : 110, 40))) desk.onResult(result); });
    const eyes = { ...one.eyes!, compare: ([made]: readonly unknown[][]) => Promise.resolve(made!.map(() => ({ before: 0, given: null, known: '' }))) } as unknown as DeskTask['eyes'];
    await takeDesk({ ...one, files: names, eyes, freshEye: watching });
    expect(later.length).toBeGreaterThan(0);
    expect(wordsOf(heard[4]?.at(-1))).toContain('would keep that one');
    later.length = 0; faults = ['{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}'];
    const png = { pictures: [{ kept: 'result', as: 'a.png' }], say: 'Mended.' }, two = task([call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done), call('run', { program: 'y', look: [{ of: 'result' }] }), call('finish', png), call('finish', png)], (text, desk) => { for (const result of picture('result', 1, flat(text === 'x' ? 130 : 110, 40))) desk.onResult(result); }).task;
    const end = await takeDesk({ ...two, freshEye: watching });
    expect(later.length).toBeGreaterThan(0);
    expect((end.outcome.results[0] as { readonly bytes: Uint8Array }).bytes[60]).toBe(130);
  });
  it('reads a plain name as the picture it is, and says it when the list cannot be read', async () => {
    const { heard, task: one } = task([made('result'), call('finish', { pictures: [{ file: 'result' }], say: 'x' }), call('finish', { pictures: 'result', say: 'It is darker.' })], (_text, desk) => { shot('result', 120, desk); }), end = await takeDesk(one);
    expect(wordsOf(heard[2]!.at(-1))).toContain('cannot be read');
    expect(namesOf(end)).toEqual(['a-new.jpg']);
  });
  it('gives the finished one of two when the other is as it was, and keeps what was right when only the mended one comes again', async () => {
    const both = [{ kept: 'result-a', as: 'a.jpg' }, { kept: 'result-b', as: 'b.jpg' }], two = (script: Block[][], level: number) => { const { task: one } = task(script, (_text, desk) => { shot('result-a', 120, desk); shot('result-b', level, desk); }); return { ...one, files: ['a.jpg', 'b.jpg'], eyes: { ...one.eyes!, compare: () => Promise.resolve([0, 1].map((before) => ({ before, given: null, known: '' }))) } }; };
    const same = two([made('result-a', 'result-b'), ...Array.from({ length: 4 }, () => call('finish', { pictures: both, say: 'Done.' }))], 200);
    expect(namesOf(await takeDesk({ ...same, photo: () => Promise.resolve(flat(200, 40)) }))).toEqual(['a-new.jpg']);
    const mended = two([made('result-a', 'result-b'), call('finish', { pictures: both, say: 'Done.' }), made('result-a'), call('finish', { pictures: both.slice(0, 1), say: 'Mended.' })], 90);
    expect(namesOf(await takeDesk({ ...mended, isCompared: false, freshEye: looksOf(aRim) })).sort()).toEqual(['a-new.jpg', 'b-new.jpg']);
  });
  it('gives each result of several photos the name of its photo, also of one whose name holds signs that nothing kept has', async () => {
    const names = ['shop/mug.jpg', 'IMG (1).jpg'], files = (left: Block[][]) => { const { task: one } = task(left, (_text, desk) => { shot('result-mug', 120, desk); shot('result-IMG -1-', 110, desk); }, { usd: 0.05, ms: 60_000 }); return { ...one, files: names, isCompared: false }; };
    expect(namesOf(await takeDesk(files([made('x'), call('finish', { pictures: [{ kept: 'result-mug' }, { kept: 'result-IMG -1-' }], say: 'Darker.' })])))).toEqual(namesOf(await takeDesk(files([made('x'), call('finish', { pictures: [{ kept: 'result-mug', as: 'shop/mug.jpg' }, { kept: 'result-IMG -1-', as: 'IMG (1).jpg' }], say: 'Darker.' })]))));
    const broken = (await takeDesk(files(Array.from({ length: 9 }, () => call('run', { program: 'x' }))))).outcome.results.map((one) => (one as { readonly name: string }).name);
    expect(broken).toEqual(['shop/mug.png', 'IMG (1).png']);
  });
  it('never calls a mask or an older try the state that stands', async () => {
    const ends = async (...names: readonly (readonly [string, number, boolean?])[]) => { const { task: one } = task(Array.from({ length: 9 }, () => call('run', { program: 'x' })), (_text, desk) => { for (const [name, level, isMask] of names) shot(name, level, desk, isMask); }, { usd: 0.05, ms: 60_000 }); return (await takeDesk(one)).outcome.results; };
    expect(await ends(['result', 150], ['result-mask', 9, true], ['result-2', 100])).toMatchObject([{ name: 'a.png' }]);
    expect((await ends(['result-1', 150], ['result-2', 100])).map((one) => (one as { readonly bytes: Uint8Array }).bytes[60])).toEqual([100]);
  });
  it('gives what was handed in when Stop comes while somebody looks at it, and when that look breaks', async () => {
    const stop = new AbortController(), stood: string[][] = [], script = () => [made('dark'), call('finish', { pictures: [{ kept: 'dark', as: 'a.jpg' }], say: 'Done.' })], run = (_text: string, desk: DeskFiles): void => { shot('dark', 120, desk); };
    await expect(takeDesk({ ...task(script(), run).task, signal: stop.signal, onStands: (one) => { stood.push(namesOf(one)); }, freshEye: () => { stop.abort(); return Promise.reject(new Error('stopped')); } })).rejects.toThrow();
    expect(stood).toEqual([['a-new.jpg']]);
    const end = await takeDesk({ ...task(script(), run).task, freshEye: () => Promise.reject(new TypeError('x is undefined')) });
    expect([namesOf(end), end.looks[0]?.doubts]).toEqual([['a-new.jpg'], null]);
  });
  it('lets the last answer hear once that a name in it is wrong', async () => {
    const { task: one } = task([made('dark mug'), call('run', { program: 'x' }), call('run', { program: 'x' }), call('finish', { pictures: [{ kept: 'mug', as: 'a.jpg' }], say: 'x' }), call('finish', { pictures: [{ kept: 'dark_mug', as: 'a.jpg' }], say: 'x' })], (_text, desk) => { shot('dark mug', 120, desk); }, { usd: 0.034, ms: 60_000 });
    expect(namesOf(await takeDesk(one))).toEqual(['a-new.jpg']);
  });
  it('runs a program that came between the marks of a code block', async () => {
    const ran: string[] = [], { task: one } = task([call('run', { program: '```js\nkeep(1)\n```' }), call('run', { program: 'const a = `x`;' }), call('ask', { question: 'Which?' })], (text) => { ran.push(text); });
    await takeDesk(one);
    expect(ran).toEqual(['keep(1)', 'const a = `x`;']);
  });
  it('lets the stronger one mend what was seen late, while there is still room for it', async () => {
    const by: (string | undefined)[] = [], says = ['{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A black rest"}]}', '{"faults":[]}', '{"faults":[]}'];
    let level = 150;
    const { task: one } = task([...Array.from({ length: 5 }, () => call('run', { program: 'x', look: [{ of: 'result' }] })), call('finish', done), call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done)], (_text, desk) => { for (const result of picture('result', 1, flat(level -= 10, 40))) desk.onResult(result); }, { usd: 0.1, ms: 60_000 });
    const end = await takeDesk({ ...one, stronger: 'lead', talk: (...all) => { by.push(all[0].model); return one.talk(...all); }, freshEye: (page) => Promise.resolve({ text: page === CLOSE_PAGE ? isThere : says.shift()!, usd: 0 }) });
    expect(by).toEqual([...Array.from({ length: 6 }, () => 'small'), 'lead', 'lead']);
    expect(end.looks).toMatchObject([{ doubts: [] }]);
  });
  const show = call('run', { program: 'x', look: [{ of: 'result' }] }), clean = '{"faults":[]}', rim = '{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}';
  const eye = (...says: string[]): DeskTask['freshEye'] => (_page, _said, size) => Promise.resolve({ text: (size === 'small' ? says.shift() : undefined) ?? clean, usd: 0 });
  it('asks once more after an answer that did not come, and gives the best state when none comes again', async () => {
    const { heard, task: one } = task([show, call('finish', done)], kept('result', 120)), { talk } = one, fails = [2], broken = (): Error => Object.assign(new NoAnswer('The line broke.'), { isPassing: true });
    let count = 0;
    const end = await takeDesk({ ...one, freshEye: eye(), talk: (ask, signal) => (fails.includes(count += 1) ? Promise.reject(broken()) : talk(ask, signal)) });
    expect([end.outcome.answer?.say, heard.length, end.isUnseen]).toEqual(['It is darker.', 2, undefined]);
    const later = task([show, show, show], kept('result', 120)).task, again = later.talk;
    count = 0;
    expect(await takeDesk({ ...later, talk: (ask, signal) => ((count += 1) > 1 ? Promise.reject(new Error('This is no question.')) : again(ask, signal)) })).toMatchObject({ isUnseen: true, isCutOff: true });
  });
  it('tells what stands only when there is something, also what was handed in and sent back', async () => {
    const stood: string[] = [], { task: one } = task([call('run', { program: 'mask' }), call('run', { program: 'result', look: [{ of: 'result' }] }), call('finish', done), call('finish', { ...done, say: 'That is a shadow.' })], (text, desk) => { kept(text, 120)(text, desk); });
    await takeDesk({ ...one, freshEye: eye(rim), onStands: ({ isUnseen, outcome }) => { stood.push(`${outcome.results.length.toString()}${isUnseen ? ' unseen' : ''}`); } });
    expect(stood).toEqual(['1 unseen', '1 unseen', '1']);
  });
  it('says of a remark of its own that it may be no fault, and takes the same picture again as it is', async () => {
    const advice = 'List it in black only if you stock it.', { heard, task: one } = task([show, call('finish', { ...done, open: advice }), call('finish', { ...done, say: `It is darker. ${advice}` })], kept('result', 120)), end = await takeDesk({ ...one, freshEye: () => Promise.resolve({ text: '', usd: 0 }) });
    expect(wordsOf(heard[2]!.at(-1))).toMatch(/nothing was found against it but what you say yourself: List it[^]*with the same picture/iu);
    expect([end.turns, end.outcome.answer?.say, end.doubts.filter((why) => why.includes(advice)), end.outcome.results.length]).toEqual([3, `It is darker. ${advice}`, [], 1]);
  });
  it('hands over at once what others looked at and found right, with the remark of whoever made it', async () => {
    const { task: one } = task([show, call('finish', { ...done, open: 'The rim is a little soft.' })], kept('result', 120)), end = await takeDesk({ ...one, freshEye: eye() });
    expect([end.turns, end.isCutOff, end.outcome.results.length, end.doubts]).toEqual([2, false, 1, ['The rim is a little soft.']]);
  });
  it('shows what a program kept as a result by itself, whole and where it changed, and no cut or mask', async () => {
    const { heard, task: one } = task([call('run', { program: 'x' }), call('run', { program: 'y' }), call('finish', done)], (text, desk) => { for (const result of picture(text === 'x' ? 'state' : 'result', 1, flat(200, 90))) desk.onResult(result); });
    await takeDesk({ ...one, freshEye: eye() });
    expect(wordsOf(heard[1]!.at(-1))).not.toContain('[picture]');
    expect(wordsOf(heard[2]!.at(-1))).toMatch(/result as it is now, the whole, at 200 %\n\[picture\]\nresult, where it changed, \[/u);
  });
  it('keeps the good picture of one photo when only that of the other is handed in again', async () => {
    let level = 150;
    const two = { pictures: [{ kept: 'one', as: 'a.jpg' }, { kept: 'two', as: 'b.jpg' }], say: 'Both.' }, only = { pictures: [{ kept: 'two', as: 'b.jpg' }], say: 'The second again.' }, looks = [{ of: 'one' }, { of: 'two' }];
    const { task: one } = task([call('run', { program: 'x', look: looks }), call('finish', two), call('run', { program: 'y', look: looks }), call('finish', only)], (text, desk) => { if (text === 'x') kept('one', 120)(text, desk); kept('two', level -= 20)(text, desk); });
    const end = await takeDesk({ ...one, files: ['a.jpg', 'b.jpg'], isCompared: false, freshEye: eye(clean, rim), eyes: { ...one.eyes!, compare: ([made]) => Promise.resolve(made.map(() => ({ before: 0, given: null, known: '' }))) } });
    expect(end.outcome.results.map((result) => [result.name, (result as { readonly bytes: Uint8Array }).bytes[60]])).toEqual([['b-new.jpg', 110], ['a-new.jpg', 120]]);
    expect(end.looks.map(({ name }) => name).sort()).toEqual(['a-new.jpg', 'b-new.jpg']);
    const lookOf = (name: string): typeof end.looks => end.looks.filter((one) => one.name === name);
    // Beside the pictures of the short way it is the same.
    const first = { ...end, outcome: { ...end.outcome, results: end.outcome.results.slice(1) }, looks: lookOf('a-new.jpg') }, made = { ...end, outcome: { ...end.outcome, results: end.outcome.results.slice(0, 1) }, looks: lookOf('b-new.jpg') };
    expect(besideFirst(made, first, ['a.jpg', 'b.jpg']).outcome.results.map(({ name }) => name)).toEqual(['b-new.jpg', 'a-new.jpg']);
    expect(besideFirst(made, first, ['b.jpg'])).toBe(made);
  });
  it('takes the same picture under another name or with other words as a new answer', async () => {
    const { task: one } = task([show, call('finish', done), call('finish', { ...done, say: 'That is a shadow, not a rim.', open: 'a faint shadow' })], kept('result', 120)), end = await takeDesk({ ...one, freshEye: eye(rim) });
    expect([end.outcome.answer?.say, end.doubts, end.looks[0]?.doubts?.map(({ why }) => why)]).toEqual(['That is a shadow, not a rim.', ['a faint shadow'], ['A rim']]);
    const { task: other } = task([show, call('finish', done), call('finish', { ...done, pictures: [{ kept: 'result', as: 'a.png' }] })], kept('result', 120));
    expect((await takeDesk({ ...other, freshEye: eye(rim) })).outcome.results[0]!.name).toBe('a.png');
  });
  it('lets a stronger model go on at the same desk once the same was sent back twice', async () => {
    const asked: string[] = [], finish = call('finish', done);
    let level = 150;
    const { task: one } = task([show, finish, show, finish, show, finish], (text, desk) => { kept('result', level -= 20)(text, desk); }), { talk } = one;
    await takeDesk({ ...one, stronger: 'lead', freshEye: eye(rim, rim), talk: (ask, signal) => { asked.push(ask.model); return talk(ask, signal); } });
    expect(asked).toEqual(['small', 'small', 'small', 'small', 'lead', 'lead']);
  });
  it('goes on with another model and all that was said when the one that leads cannot be had, in the middle of the work, too', async () => {
    const asked: string[] = [], why: unknown[] = [], gone = new NoAnswer('used up'), { heard, task: one } = task([show, call('finish', done)], kept('result', 120)), { talk } = one;
    const end = await takeDesk({ ...one, model: 'lead', instead: 'large', onInstead: (error) => { why.push(error); }, freshEye: eye(), talk: (ask, signal) => { asked.push(ask.model); return ask.model === 'lead' && asked.length > 1 ? Promise.reject(gone) : talk(ask, signal); } });
    expect([asked, why, end.outcome.answer?.did, heard.at(-1)!.length]).toEqual([['lead', 'lead', 'large'], [gone], 'done', 3]);
  });
});
it('never takes out what nobody has seen yet, and names the views that do not fit', async () => {
  const six = { views: Array.from({ length: 6 }, () => ({ of: 'result', against: 'a.jpg' })) }, { heard, task: one } = task([call('run', { program: 'x' }), call('look', six), call('finish', done)], (_text, desk) => { for (const result of picture('result', 1, flat(120, 60))) desk.onResult(result); });
  await takeDesk({ ...one, freshEye: () => Promise.resolve({ text: '{"faults":[]}', usd: 0 }) });
  const told = wordsOf(heard[2]!.at(-1));
  expect(told.match(/\[picture\]/gu)).toHaveLength(12);
  expect(told).toContain('Not shown, for so much does not fit');
  expect(told).not.toContain('taken out');
});
it('takes old pictures out together, never the given photos', () => {
  const view = { is: 'picture', pixels: flat(1) } as const, turns: Turn[] = Array.from({ length: MOST_PICTURES + 2 }, () => ({ by: 'desk', said: [view], replies: [] }) as const), left = withoutOld(turns), count = (all: readonly Turn[]): number => all.filter((turn) => turn.by === 'desk' && turn.said[0]?.is === 'picture').length;
  expect(left[0]).toBe(turns[0]);
  expect(count(left)).toBe(LEFT_PICTURES + 1);
  expect(withoutOld(left)).toBe(left);
  const thought: Turn = { by: 'model', blocks: [{ type: 'thinking', signature: 'x' }, ...call('look', {})] };
  expect(withoutOld([...turns, thought]).at(-1)).toEqual({ by: 'model', blocks: call('look', {}) });
  expect(withoutOld([turns[0]!, thought])[1]).toBe(thought);
});
it('holds a finished picture against the size that was given in numbers', () => {
  const one = (width: number): ProgramBoxResult[] => [{ kind: 'picture', name: 'lamp.jpg', width, height: 24, quality: null, bytes: new Uint8Array(width * 24 * 4).fill(255) }], named = { size: [24, 24] } as const;
  expect([notAsNamed(named, one(24)), notAsNamed({}, one(20))]).toEqual([null, null]);
  expect(notAsNamed(named, one(20))).toContain('“lamp.jpg” is 20 × 24 px and not 24 × 24 px');
});
it('tells kept names from the names of files', () => { expect(nameOfOut('~kept/the jar~2.png')).toBe('the jar'); expect(nameOfOut('kept/a.png')).toBeNull(); });
it('says of no photo that it has no picture where the short way made it and the desk only remade the others', async () => {
  const files = ['mug.jpg', 'bowl.jpg', 'vase.jpg'], close = { places: [], isPair: false, ground: null }, doubts = [{ place: null, why: 'A finger.' }], shown = (name: string): ProgramBoxResult => ({ ...picture(name, 1, flat(120, 40))[1]!, name });
  const first = { looks: [{ name: 'mug-new.jpg', doubts, close }, { name: 'bowl-new.jpg', doubts, close }, { name: 'vase-new.jpg', doubts: [], close }], outcome: { results: files.map((name) => shown(name.replace('.', '-new.'))), printed: '', answer: { did: 'done', say: 'Done.', value: null } } } as const;
  const finish = call('finish', { pictures: [{ kept: 'one', as: 'mug-new.jpg' }, { kept: 'two', as: 'bowl-new.jpg' }], say: 'Both are clean now.' }), { task: one } = task([call('run', { program: 'x', look: [{ of: 'one' }, { of: 'two' }] }), finish, finish], (_text, desk) => { for (const result of [...picture('one', 1, flat(120, 40)), ...picture('two', 2, flat(110, 40))]) desk.onResult(result); });
  const all = besideFirst(await takeDesk({ ...one, wish: 'Fond bleu', files, freshEye: () => Promise.resolve({ text: '{"faults":[]}', usd: 0 }) }), first, files);
  expect([all.outcome.results.length, JSON.stringify([all.looks, all.doubts, loneIn('Fond bleu', files, all.outcome, all.looks, all.doubts)]).includes('no picture of')]).toEqual([3, false]);
});
it('tells the person what was measured where no look spoke, whatever they asked, and lets it weigh nothing', async () => {
  for (const eye of ['no answer', 'nothing found'] as const) {
    const { task: one } = task([call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done), call('finish', done)], (_text, desk) => { for (const result of picture('result', 1, flat(120, 60))) desk.onResult(result); });
    const end = await takeDesk({ ...one, wish: 'sans fond', freshEye: () => (eye === 'no answer' ? Promise.reject(new NoAnswer('nobody')) : Promise.resolve({ text: '{"faults":[]}', usd: 0 })) });
    expect([eye, end.doubts, end.against, end.looks.map(({ doubts }) => doubts)]).toEqual(eye === 'no answer' ? [eye, [expect.stringContaining('No part of it is see-through.')], 2, [null]] : [eye, [], 0, [[]]]);
  }
});
