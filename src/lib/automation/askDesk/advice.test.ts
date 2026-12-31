import { describe, expect, it, vi } from 'vitest';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { Doubt } from '@/lib/automation/askLook/look';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { outName } from '@/lib/automation/programBox/keptNames';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';

import { ADVICE_PAGE, readAdvice, type Advisor } from './advice';
import { CLOSE_PAGE } from './closeLook';
import { takeDesk, type DeskTask } from './takeDesk';
import type { Block, Said, Turn } from './talk';
import { Trail } from './trail';

const flat = (level: number): Pixels => ({ width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4).map((_, at) => (at % 4 === 3 ? 255 : at / 4 % 40 < 10 ? 60 : level)) });
const call = (name: string, input: unknown): Block[] => [{ type: 'tool_use', id: `call-${name}`, name, input }];
const make = call('run', { program: "return found[1].color('#222222');", look: [{ of: 'result' }] }), hand = call('finish', { pictures: [{ kept: 'result', as: 'a.jpg' }], say: 'It is darker.' });
const RIM = '{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim of the old color"}]}', WAY = 'TROUBLE: the rim is old ground.\nWAY: `found[1].shrink(1)` from `result`.\nCHECK: the left side.';
const textOf = (said: readonly Said[]): string => said.map((one) => (one.is === 'words' ? one.text : '[picture]')).join('\n'), heardIn = (turn: Turn | undefined): string => (turn?.by === 'desk' ? textOf([...turn.replies.flatMap(({ said }) => said), ...turn.said]) : '');

/** Each program makes the picture a little darker; the small eye says `eyes` in turn, then finds nothing. From close by each of them is really there, and once they are through nothing is. */
function atWork(script: readonly Block[][], eyes: readonly string[], more: Partial<DeskTask> = {}) {
  const left = [...script], says = [...eyes], named = eyes.length, heard: Turn[][] = [], by: string[] = [], tools: string[][] = [];
  let level = 200, closes = 0;
  const task: DeskTask = {
    wish: 'Make it darker', files: ['a.jpg'], lists: '', page: 'THE LIBRARY', model: 'small', memory: newMemory(), signal: new AbortController().signal, limits: { usd: 1, ms: 60_000 },
    photo: () => Promise.resolve(flat(220)), cutOut: vi.fn(), imagine: vi.fn(), agree: () => Promise.resolve(false), isCompared: false,
    ports: { cutout: vi.fn(), ask: vi.fn() },
    eyes: { compare: () => Promise.resolve([{ before: 0, given: null, known: '' }]), over: vi.fn(), gain: () => Promise.resolve(0) },
    run: (_text, _tools, desk) => {
      const { data, height, width } = flat(level -= 20);
      desk.onResult({ kind: 'file', name: outName('result', 1, 'json'), bytes: new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0 } })) });
      desk.onResult({ kind: 'picture', name: outName('result', 1, 'png'), width, height, quality: null, bytes: new Uint8Array(data) });
      return Promise.resolve({ results: [], answer: null, printed: '' });
    },
    talk: (ask) => { heard.push([...ask.turns]); by.push(ask.model); tools.push(ask.tools.map(({ name }) => name)); return Promise.resolve({ blocks: left.shift() ?? [], usd: 0.01, ms: 1, isCut: false }); },
    // From close by a fault is there as often as it was named, and then it is mended.
    freshEye: (page, _said, size) => Promise.resolve({ text: page === CLOSE_PAGE ? JSON.stringify({ places: [{ place: 1, shows: '', there: (closes += 1) <= named, plain: true }] }) : (size === 'small' ? says.shift() : undefined) ?? '{"faults":[]}', usd: 0 }),
    ...more,
  };
  return { task, heard, by, tools };
}
const advisor = (...answers: string[]): { readonly given: Advisor; readonly asked: { page: string; said: readonly Said[] }[] } => { const asked: { page: string; said: readonly Said[] }[] = [], left = [...answers]; return { asked, given: { ask: (page, said) => { asked.push({ page, said }); return Promise.resolve({ text: left.shift() ?? '', usd: 0.02 }); } } }; };

describe('advice at the desk', () => {
  it('is asked for once two looks name the same place, sees what stands and what was tried, and the small one goes on with it', async () => {
    const { asked, given } = advisor(WAY), { by, heard, task } = atWork([make, hand, make, hand, make, hand], [RIM, RIM], { advisor: given, stronger: 'lead' }), end = await takeDesk(task);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.page).toBe(`${ADVICE_PAGE}THE LIBRARY`);
    const said = textOf(asked[0]!.said);
    expect(said).toMatch(/The owner's words: Make it darker[^]*The state that stands, kept as `result`[^]*A doubtful place[^]*A rim of the old color\n\[picture\][^]*1\. `return found\[1\]\.color\('#222222'\);` → sent back: A rim[^]*Two looks found a fault at the same place/u);
    expect(heardIn(heard[4]!.at(-1))).toContain('WAY: `found[1].shrink(1)` from `result`.');
    // While it may still be asked, nobody takes over.
    expect(by).toEqual(Array.from({ length: 6 }, () => 'small'));
    expect([end.outcome.answer?.did, end.usd]).toEqual(['done', expect.closeTo(0.08, 5) as number]);
  });
  it('is never asked for what goes well, and nothing changes without it', async () => {
    const { asked, given } = advisor(WAY), easy = atWork([make, hand], [], { advisor: given });
    expect((await takeDesk(easy.task)).turns).toBe(2);
    expect(asked).toEqual([]);
    const without = atWork([make, hand, make, hand, make, hand], [RIM, RIM]);
    await takeDesk(without.task);
    expect(without.tools[0]).toEqual(['run', 'look', 'finish', 'ask']);
    expect(heardIn(without.heard[4]!.at(-1))).not.toContain('more experience');
  });
  it('goes on without a word when the larger one cannot be had, and asks it twice at most', async () => {
    const ask = vi.fn<Advisor['ask']>().mockRejectedValue(new NoAnswer('Nobody there.')), { heard, task } = atWork([make, hand, make, hand, make, hand, make, hand], [RIM, RIM, RIM], { advisor: { ask } });
    expect((await takeDesk(task)).outcome.results).toHaveLength(1);
    expect(ask.mock.calls.length).toBeLessThanOrEqual(2);
    expect(heard.flatMap((turns) => turns.map(heardIn)).join('\n')).not.toContain('more experience');
  });
  it('lets it end with nothing at once when the advice is that it cannot be done', async () => {
    const no = call('finish', { pictures: [], say: 'It cannot be done.' }), { asked, given } = advisor('TROUBLE: nothing shows there.\nCANNOT: The photo does not show the back.'), { task } = atWork([make, no, no], [], { advisor: given }), end = await takeDesk(task);
    expect([asked.length, end.turns, end.outcome.answer]).toEqual([1, 3, { did: 'refuse', say: 'It cannot be done.', value: null }]);
  });
  it('answers a question of whoever works, only when that is switched on', async () => {
    const { asked, given } = advisor(WAY), { heard, task, tools } = atWork([make, call('advise', { question: 'Which rim is it?' }), hand], [], { advisor: { ...given, isAsked: true } });
    await takeDesk(task);
    expect(tools[0]).toContain('advise');
    expect(textOf(asked[0]!.said)).toContain('Their question: Which rim is it?');
    expect(heardIn(heard[2]!.at(-1))).toContain('CHECK: the left side.');
  });
});

describe('taking over early', () => {
  const stop = call('run', { program: 'nothing here' });
  it('goes on from what stands and what was tried, not from the whole conversation, and stays', async () => {
    const { by, heard, task } = atWork([make, hand, make, hand, make, hand], [RIM, RIM], { stronger: 'large', isEarly: true, isBriefed: true }), end = await takeDesk(task);
    expect(by).toEqual(['small', 'small', 'small', 'small', 'large', 'large']);
    expect(heard[4]).toHaveLength(1);
    const said = heardIn(heard[4]![0]);
    expect(said).toMatch(/The owner's words: Make it darker[^]*The state that stands, kept as `result`[^]*A doubtful place[^]*What was tried, in turn:\n1\. [^]*→ sent back: A rim[^]*Kept on the desk: result[^]*Two looks found a fault at the same place\. You go on in their place/u);
    expect([heard[5]!.length, heardIn(heard[5]![0]) === said, end.outcome.answer?.did]).toEqual([3, true, 'done']);
  });
  it('leaves the first one its own conversation when nobody larger can be had', async () => {
    const one = atWork([make, hand, make, hand, make, hand], [RIM, RIM], { stronger: 'large', isEarly: true, isBriefed: true });
    const end = await takeDesk({ ...one.task, talk: (ask, signal) => (ask.model === 'large' ? Promise.reject(new NoAnswer('Nobody there.')) : one.task.talk(ask, signal)) });
    expect(one.by).toEqual(Array.from({ length: 6 }, () => 'small'));
    expect([one.heard[4]!.length, end.outcome.answer?.did]).toEqual([9, 'done']);
  });
  it('goes on in the same conversation unless it is briefed', async () => {
    const { by, heard, task } = atWork([make, hand, make, hand, make, hand], [RIM, RIM], { stronger: 'large', isEarly: true });
    await takeDesk(task);
    expect([by[4], heard[4]!.length]).toEqual(['large', 9]);
  });
  it('has its turn before a mend that gained nothing goes out with its faults, in the app too', async () => {
    const all = [make, hand, make, hand, make, hand], quiet = atWork(all, [RIM, RIM], { stronger: 'large', onStands: () => undefined }), early = atWork(all, [RIM, RIM], { stronger: 'large', isEarly: true, onStands: () => undefined });
    expect([(await takeDesk(quiet.task)).looks[0]!.doubts!.length, quiet.by]).toEqual([1, ['small', 'small', 'small', 'small']]);
    expect([(await takeDesk(early.task)).looks[0]!.doubts!.length, early.by]).toEqual([0, ['small', 'small', 'small', 'small', 'large', 'large']]);
  });
  it('comes at one way that stops twice, before anything was handed in', async () => {
    const run: DeskTask['run'] = () => Promise.reject(new ProgramBoxError('program', 'Error: no edge there', 1)), { by, heard, task } = atWork([stop, stop, stop], [], { stronger: 'large', isEarly: true, isBriefed: true, run, limits: { usd: 1, ms: 60_000, steps: 3 } });
    await takeDesk(task);
    expect(by).toEqual(['small', 'small', 'large']);
    expect(heardIn(heard[2]![0])).toMatch(/Nothing stands yet[^]*1\. `nothing here` → stopped: [^]*2\. [^]*The same way failed twice/u);
  });
});

describe('the signs', () => {
  const at = (left: number, why = 'A rim'): Doubt => ({ why, place: { box: { left, top: 0, right: left + 10, bottom: 10 } } as unknown as NonNullable<Doubt['place']> });
  it('sees the same place again, the same wish undone, a mend that made it worse, and one way that stops twice', () => {
    const signOf = (work: (trail: Trail) => void): ReturnType<Trail['sign']> => { const trail = new Trail(); work(trail); return trail.sign(); };
    expect(signOf((one) => { one.back([at(0)], false); one.back([at(50)], false); })).toBeNull();
    expect(signOf((one) => { one.back([at(0)], false); one.back([at(50), at(5)], false); })).toBe('again');
    expect(signOf((one) => { for (let n = 0; n < 2; n += 1) one.back([{ place: null, why: 'Not done', isMissed: true }], false); })).toBe('again');
    expect(signOf((one) => { one.back([at(0)], true); })).toBe('worse');
    expect(signOf((one) => { one.ran('a', 'It stopped in line 3: Error: no edge at [1, 2, 3, 4]', true); one.ran('b', 'It stopped in line 9: Error: no edge at [5, 6, 7, 8]', true); })).toBe('same way');
    expect(signOf((one) => { one.ran('a', 'It stopped in line 3: Error: no edge', true); one.ran('b', 'It stopped in line 3: Error: x is not defined', true); })).toBeNull();
    for (const slip of ['TypeError: found[2].join(...).fillHoles is not a function', "Error: This is no picture, but a mask: mask.cut('the jar') makes a thing of it."]) expect(signOf((one) => { for (let n = 0; n < 3; n += 1) one.ran('a', `It stopped in line 3: ${slip}`, true); })).toBeNull();
    expect(signOf((one) => { one.gaveUp('No.'); one.helped(); })).toBeNull();
  });
});

it('reads only lines of the kinds it knows, at most six, and no program', () => {
  expect(readAdvice('Well.\n**TROUBLE:** a rim.\n- WAY: `.rim(3)`\n```js\nWAY: a program\n```')).toEqual({ kind: 'way', text: 'TROUBLE: a rim.\nWAY: `.rim(3)`' });
  expect(readAdvice('TROUBLE: gone.\nGENERATE: [1, 2, 3, 4], the back of the box')?.kind).toBe('generate');
  expect(readAdvice(Array.from({ length: 9 }, () => 'WAY: x').join('\n'))?.text.split('\n')).toHaveLength(6);
  expect([readAdvice('TROUBLE: a rim.'), readAdvice('')]).toEqual([null, null]);
});
