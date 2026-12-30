import { describe, expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { nameOfOut, outName } from '@/lib/automation/programBox/keptNames';
import { ProgramBoxError, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import type { DeskFiles } from './desk';
import { namedIn } from './handOver';
import { takeDesk, type DeskTask } from './takeDesk';
import { LEFT_PICTURES, MOST_PICTURES, withoutOld, type Block, type Turn } from './talk';

const flat = (level: number, spot = 0): Pixels => { const data = new Uint8ClampedArray(40 * 30 * 4).fill(255); for (let at = 0; at < data.length; at += 4) { const is = at / 4 % 40 < 10 ? spot || level : level; data[at] = is; data[at + 1] = is; data[at + 2] = is; } return { width: 40, height: 30, data }; };
const picture = (name: string, n: number, one: Pixels): ProgramBoxResult[] => [
  { kind: 'file', name: outName(name, n, 'json'), bytes: new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0 } })) },
  { kind: 'picture', name: outName(name, n, 'png'), width: one.width, height: one.height, quality: null, bytes: new Uint8Array(one.data) },
];
const call = (name: string, input: unknown): Block[] => [{ type: 'tool_use', id: `call-${name}`, name, input }];
const good = '{"asked":[{"ok":true,"see":"it"}],"stands":[],"whole":[],"first":[],"close":[]}';

function task(script: readonly Block[][], run: (text: string, desk: DeskFiles) => void, limits = { usd: 1, ms: 60_000 }, price = 0.01): { readonly task: DeskTask; readonly heard: Turn[][] } {
  const heard: Turn[][] = [], left = [...script];
  return { heard, task: {
    wish: 'Make it darker', files: ['a.jpg'], lists: '', page: 'page', model: 'small', memory: newMemory(), signal: new AbortController().signal, limits,
    photo: () => Promise.resolve(flat(200, 90)), cutOut: vi.fn(), imagine: vi.fn(), agree: () => Promise.resolve(false),
    ports: { cutout: vi.fn(), ask: () => Promise.resolve({ text: good, usd: 0, ms: 1 }) },
    eyes: { compare: () => Promise.resolve([{ before: 0, given: null, known: '' }]), over: ({ one }) => Promise.resolve({ looked: { name: one.name, doubts: [], close: { places: [], isPair: false, ground: null } }, now: null }), gain: () => Promise.resolve(0) },
    run: (text, _tools, desk) => { run(text, desk); return Promise.resolve({ results: [], answer: null, printed: '' }); },
    talk: ({ turns }) => { heard.push([...turns]); return Promise.resolve({ blocks: left.shift() ?? [], usd: price, ms: 1, isCut: false }); },
  } };
}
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
  it('hands nothing over that nobody has looked at, and nothing that is the photo as it was', async () => {
    const { heard, task: one } = task([call('run', { program: 'x' }), call('finish', done), call('look', { views: [{ of: 'result' }] }), call('finish', done), call('ask', { question: 'How dark?' })], (_text, desk) => { for (const result of picture('result', 1, flat(200, 90))) desk.onResult(result); });
    const end = await takeDesk(one);
    expect(wordsOf(heard[2]!.at(-1))).toContain('nobody has looked at result');
    expect(wordsOf(heard[4]!.at(-1))).toContain('nothing a person sees was changed');
    expect(end.outcome.answer).toMatchObject({ did: 'ask', say: 'How dark?' });
  });
  it('asks the large model only about what the small one lets pass, and sends back what that one finds', async () => {
    const asked: string[] = [], wick = '{"faults":[{"piece":1,"at":[0,0,500,500],"why":"The wick is red"}]}', says = ['{"faults":[{"piece":1,"at":[0,0,500,500],"why":"A rim"}]}', '{"faults":[]}', wick, '{"faults":[]}', '{"faults":[]}'];
    let level = 150;
    const again = [call('run', { program: 'x', look: [{ of: 'result' }] }), call('finish', done)], { heard, task: one } = task([...again, ...again, ...again], (_text, desk) => { for (const result of picture('result', 1, flat(level -= 20, 40))) desk.onResult(result); });
    const end = await takeDesk({ ...one, freshEye: (_page, _said, size) => { asked.push(size); return Promise.resolve({ text: says.shift()!, usd: 0 }); } });
    expect(asked).toEqual(['small', 'small', 'large', 'small', 'large']);
    expect(wordsOf(heard[2]!.at(-1))).toContain('A rim');
    expect(wordsOf(heard[4]!.at(-1))).toContain('The wick is red');
    expect(end.looks).toEqual([]);
  });
  it('gives the best state, and says so, when the money is used up', async () => {
    const more = Array.from({ length: 9 }, () => call('run', { program: 'x' })), { task: one } = task(more, (_text, desk) => { for (const result of picture('result', 1, flat(120, 60))) desk.onResult(result); }, { usd: 0.05, ms: 60_000 });
    const end = await takeDesk(one);
    expect(end).toMatchObject({ isCutOff: true, turns: 6 });
    expect(end.outcome.results).toHaveLength(1);
    expect(end.looks[0]?.doubts?.[0]?.why).toContain('before it was finished');
  });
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
it.each([
  ['The mug on a soft sage green, #C9D3C0.', { ground: '#c9d3c0' }], ['The headphones in cream, #EDE6D8.', {}], ['The two bags on plain white.', { ground: '#ffffff' }], ['The white candle in dark red, #7C1F2B.', {}],
  ['crop to the watch and make it 4:5', { shape: [4, 5] }], ['1200 x 1200, transparent background', { size: [1200, 1200], ground: 'clear' }], ['Only the bottles on cream, #F6F0E4, without the hand.', { ground: '#f6f0e4' }],
])('reads only what a wish names: %s', (wish, check) => { expect(namedIn(wish)).toEqual(check); });
it('tells kept names from the names of files', () => { expect(nameOfOut('~kept/the jar~2.png')).toBe('the jar'); expect(nameOfOut('kept/a.png')).toBeNull(); });
