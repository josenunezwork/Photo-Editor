/** What was saved is the owner's, also when the time ends in the middle of a turn, a program or a look. */
import { afterEach, expect, it, vi } from 'vitest';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { outName } from '@/lib/automation/programBox/keptNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { takeDesk, type DeskTask } from './takeDesk';
import type { Block } from './talk';

const flat = (level: number, spot = 40): Pixels => { const data = new Uint8ClampedArray(40 * 30 * 4).fill(255); for (let at = 0; at < data.length; at += 4) data.fill(at / 4 % 40 < 10 ? spot : level, at, at + 3); return { width: 40, height: 30, data }; };
const savedAs = (name: string, one: Pixels): ProgramBoxResult[] => [
  { kind: 'file', name: outName(name, 1, 'json'), bytes: new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0, savedAs: `${name}.jpg` } })) },
  { kind: 'picture', name: outName(name, 1, 'png'), width: one.width, height: one.height, quality: null, bytes: new Uint8Array(one.data) },
];
const run: Block[] = [{ type: 'tool_use', id: 'r', name: 'run', input: { program: 'save', look: [{ of: 'mug' }] } }], finish: Block[] = [{ type: 'tool_use', id: 'f', name: 'finish', input: { pictures: [{ kept: 'mug' }], say: 'All of it is done.', open: '' } }];
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
const taskOf = (script: readonly Block[][], more: Partial<DeskTask> = {}): DeskTask => {
  const left = [...script];
  return {
    wish: 'Make all of them darker', files: ['mug.jpg', 'bowl.jpg'], lists: '', page: 'page', model: 'small', memory: newMemory(), signal: new AbortController().signal, limits: { usd: 1, ms: 250 }, isCompared: false,
    photo: () => Promise.resolve(flat(200, 90)), cutOut: vi.fn(), imagine: vi.fn(), agree: () => Promise.resolve(false), ports: { cutout: vi.fn(), ask: () => Promise.reject(new Error('nobody is asked')) },
    freshEye: () => Promise.resolve({ text: '{"faults":[]}', usd: 0 }),
    eyes: { compare: () => Promise.resolve([{ before: 0, given: null, known: '' }]), over: () => never(), gain: () => Promise.resolve(0) },
    run: (_text, _tools, desk) => { for (const one of savedAs('mug', flat(120))) desk.onResult(one); return Promise.resolve({ results: [], answer: null, printed: '' }); },
    talk: () => { const blocks = left.shift(); return blocks ? Promise.resolve({ blocks, usd: 0.01, ms: 1, isCut: false }) : never(); }, ...more,
  };
};

it('hands over what was saved when the time ends while the model still writes, and says what is missing', async () => {
  const end = await takeDesk(taskOf([run]));
  expect(end.outcome.results.map(({ name }) => name)).toEqual(['mug-new.jpg']);
  expect(end.isCutOff).toBe(true);
  expect(end.outcome.answer?.say).toMatch(/not finished[^]*no picture yet of bowl\.jpg[^]*Nobody has checked it/u);
});

it('does so while somebody looks at what was handed in, and does not call it done', async () => {
  const end = await takeDesk(taskOf([run, finish], { freshEye: () => never() }));
  expect(end.outcome.results).toHaveLength(1);
  expect(end.outcome.answer?.say).toMatch(/not finished[^]*bowl\.jpg/u);
  expect(end.outcome.answer?.say).not.toContain('All of it is done');
});

it('names what was still wrong with the best that was handed in', async () => {
  const end = await takeDesk(taskOf([run, finish], { files: ['mug.jpg'], wish: 'Make the mug darker', freshEye: () => Promise.resolve({ text: '{"faults":[{"piece":0,"at":null,"why":"The handle is gone."}]}', usd: 0 }) }));
  expect(end.outcome.answer?.say).toMatch(/not finished[^]*Not right yet: The handle is gone/u);
});

it('says that nothing came of it where nothing was saved, and still throws when the person stops', async () => {
  expect((await takeDesk(taskOf([]))).outcome).toMatchObject({ results: [], answer: { did: 'refuse' } });
  const stop = new AbortController();
  setTimeout(() => { stop.abort(new Error('Stopped.')); }, 60);
  await expect(takeDesk(taskOf([run], { signal: stop.signal, talk: (_ask, signal) => new Promise((_, fail) => { signal.addEventListener('abort', () => { fail(signal.reason as Error); }); }) }))).rejects.toThrow('Stopped.');
});

const MINUTE = 60_000, LATE = 4 * MINUTE;
/** With the clock of the app: eight minutes, and a question that nobody answers ends after four, marked as one that may be answered the next time. */
async function inEightMinutes(answers: (model: string | undefined) => Block[] | null, more: Partial<DeskTask> = {}): Promise<{ readonly end: Awaited<ReturnType<typeof takeDesk>>; readonly by: readonly (string | undefined)[] }> {
  vi.useFakeTimers();
  const by: (string | undefined)[] = [], late = (): Promise<never> => new Promise((_, fail) => { setTimeout(() => { fail(Object.assign(new NoAnswer('Claude did not answer in time.'), { isPassing: true })); }, LATE); });
  const going = takeDesk(taskOf([], { files: ['mug.jpg'], limits: { usd: 1, ms: 8 * MINUTE }, eyes: { ...taskOf([]).eyes!, over: ({ one }) => Promise.resolve({ looked: { name: one.name, doubts: [], close: { places: [], isPair: false, ground: null } }, now: null }) }, talk: ({ model }) => { by.push(model); const blocks = answers(model); return blocks ? Promise.resolve({ blocks, usd: 0, ms: 1, isCut: false }) : late(); }, ...more }));
  await vi.advanceTimersByTimeAsync(9 * MINUTE);
  return { end: await going, by };
}
afterEach(() => { vi.useRealTimers(); });

it('asks the usual model at once when the strongest was waited for in vain, and not the strongest a second time', async () => {
  const left = [run, finish], onInstead = vi.fn(), { by, end } = await inEightMinutes((model) => (model === 'lead' ? null : left.shift() ?? []), { model: 'lead', instead: 'large', onInstead });
  expect(by).toEqual(['lead', 'large', 'large']);
  expect([end.outcome.answer?.did, end.outcome.results.length, onInstead.mock.calls.length]).toEqual(['done', 1, 1]);
});

it('tells the person why, when the time went by with waiting', async () => {
  const { by, end } = await inEightMinutes(() => null, { model: 'lead', instead: 'large' });
  expect(by).toEqual(['lead', 'large']);
  expect(end.outcome.answer).toMatchObject({ did: 'refuse', say: expect.stringMatching(/your photo is as it was\. For about 8 minutes of that time Claude gave no answer/u) as string });
});
