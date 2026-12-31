import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { outName, type KeptFacts } from '@/lib/automation/programBox/keptNames';
import type { Front, ProgramBoxAnswer, ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { Desk, type DeskFiles, type DeskJob } from './desk';
import { mendHere } from './mendHere';
import { takeDesk, type DeskEnd, type DeskTask } from './takeDesk';
import type { Block, Turn } from './talk';

export const flat = (level: number, width = 40, height = 30): Pixels => { const data = new Uint8ClampedArray(width * height * 4).fill(255); for (let at = 0; at < data.length; at += 4) data.fill(level, at, at + 3); return { width, height, data }; };
export const made = (name: string, one: Pixels, facts: Partial<KeptFacts> = {}): ProgramBoxResult[] => [
  { kind: 'file', name: outName(name, 1, 'json'), bytes: new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0, ...facts } })) },
  { kind: 'picture', name: outName(name, 1, 'png'), width: one.width, height: one.height, quality: null, bytes: new Uint8Array(one.data) },
];
type Ran = { readonly program: string; readonly front: Front | undefined };
const deskOf = (photo: Pixels, run: (program: string, desk: DeskFiles) => ProgramBoxAnswer | null | void, front?: Front): { readonly desk: Desk; readonly ran: Ran[] } => {
  const ran: Ran[] = [], job = {
    files: ['a.jpg'], photo: (name: string) => Promise.resolve(name === 'a.jpg' ? photo : null), memory: newMemory(), signal: new AbortController().signal, wish: '', ports: {}, facts: { rim: false, outside: false }, things: () => Promise.resolve([]), ...(front ? { front } : {}),
    run: (program: string, _tools: unknown, desk: DeskFiles, its?: Front) => { ran.push({ program, front: its }); const answer = run(program, desk) ?? null; return Promise.resolve({ results: [], answer, printed: '' }); },
  } as unknown as DeskJob;
  return { desk: new Desk(job), ran };
};

it('says which front a program is written for, and hands one of front 4 over as it was written', async () => {
  const four = deskOf(flat(200), () => null, 4), today = deskOf(flat(200), () => null);
  await four.desk.run('photo.light(0.2)');
  await today.desk.run('photo.light(0.2)');
  expect(four.ran).toEqual([{ program: 'photo.light(0.2)', front: 4 }]);
  expect(today.ran).toEqual([{ program: expect.stringMatching(/^await handedBack\(.*photo\.light\(0\.2\)\n/u) as string, front: undefined }]);
});

it('mends a small fault with a program of its own, which is one of front 3 also where the model writes front 4', async () => {
  const { desk, ran } = deskOf(flat(200), (_, files) => { for (const one of made('mended-here', flat(150))) files.onResult(one); }, 4), now = flat(150), doubt = { place: { box: { left: 1, top: 1, right: 9, bottom: 9 } }, why: 'a spot' };
  const tried = { outcome: { results: [{ kind: 'picture', name: 'a.jpg' }] }, looks: [{ name: 'a.jpg', doubts: [doubt] }], told: [], open: '' };
  await mendHere({ desk, tried, finished: [{ name: 'a.jpg', before: flat(200), now }], from: () => ({ kept: 'result', photo: 'a.jpg' }), look: () => Promise.resolve([]), resultsOf: () => [{ kind: 'picture', name: 'a.jpg' }] } as unknown as Parameters<typeof mendHere>[0]);
  expect(ran.map(({ front }) => front)).toEqual([3]);
  expect(ran[0]!.program).toContain('mendedThere(');
});

/** What came back to the model after each of its calls, and the end. `programs`: what each program that is called so does. */
type Did = { readonly made?: readonly ProgramBoxResult[]; readonly answer?: ProgramBoxAnswer };
const call = (name: string, input: unknown): Block[] => [{ type: 'tool_use', id: `call-${name}`, name, input }], run = (program: string): Block[] => call('run', { program });
const raw = (name: string, one: Pixels): ProgramBoxResult => ({ kind: 'picture', name, width: one.width, height: one.height, quality: null, bytes: new Uint8Array(one.data) });
async function led(script: readonly Block[][], programs: Readonly<Record<string, Did>>): Promise<{ readonly end: DeskEnd; readonly heard: string[]; readonly looks: number }> {
  const heard: string[] = [], left = [...script], over = vi.fn(({ one }: { readonly one: { readonly name: string } }) => Promise.resolve({ looked: { name: one.name, doubts: [], close: { places: [], isPair: false, ground: null } }, now: null }));
  const words = (turn: Turn | undefined): string => (turn?.by === 'desk' ? turn.replies.flatMap(({ said }) => said).flatMap((one) => (one.is === 'words' ? [one.text] : [])).join('\n') : '');
  const end = await takeDesk({
    wish: 'Make it darker', files: ['a.jpg'], lists: '', page: 'page', model: 'small', memory: newMemory(), signal: new AbortController().signal, limits: { usd: 1, ms: 60_000 }, front: 4, things: () => Promise.resolve([]), freshEye: undefined, isCompared: false,
    photo: () => Promise.resolve(flat(200)), cutOut: vi.fn(), imagine: vi.fn(), agree: () => Promise.resolve(false), ports: { cutout: vi.fn(), ask: () => Promise.reject(new Error('nobody')) },
    eyes: { compare: () => Promise.resolve([{ before: 0, given: null, known: '' }]), over, gain: () => Promise.resolve(0) },
    run: (program: string, _tools: unknown, desk: DeskFiles) => { const { answer = null, made: all = [] } = programs[program]!; for (const one of all) desk.onResult(one); return Promise.resolve({ results: [], answer, printed: '' }); },
    talk: ({ turns }: { readonly turns: readonly Turn[] }) => { if (turns.length > 1) heard.push(words(turns.at(-1))); return Promise.resolve({ blocks: left.shift() ?? [], usd: 0.01, ms: 1, isCut: false }); },
  } as unknown as DeskTask);
  return { end, heard, looks: over.mock.calls.length };
}
const says = (say: string, did: ProgramBoxAnswer['did'] = 'done'): ProgramBoxAnswer => ({ did, say, value: null }), names = ({ outcome }: DeskEnd): string[] => outcome.results.map(({ name }) => name);

it('hands a saved picture over under the name of its file, and not before somebody looked', async () => {
  const { end, heard, looks } = await led([run('save'), call('finish', { pictures: ['mug.jpg'], say: 'Darker.' }), call('look', { views: [{ of: 'mug' }] }), call('finish', { pictures: [{ kept: 'mug' }], say: 'Darker.' })], { save: { made: made('mug', flat(120), { savedAs: 'mug.jpg' }) } });
  expect(heard[0]).toContain('Saved for the owner, who gets it when it is handed in: mug.jpg.');
  expect(looks).toBe(1);
  expect([names(end), end.outcome.answer?.did]).toEqual([['mug.jpg'], 'done']);
});

it('takes the words of a program as the tool of the same meaning, with the same look', async () => {
  const said = await led([run('says')], { says: { made: made('mug', flat(120), { savedAs: 'mug.jpg' }), answer: says('It is darker.') } });
  expect([names(said.end), said.end.outcome.answer?.say, said.looks]).toEqual([['mug.jpg'], 'It is darker.', 1]);
  const asked = await led([run('asks')], { asks: { answer: says('Which logo?', 'ask') } });
  expect(asked.end.outcome.answer).toMatchObject({ did: 'ask', say: 'Which logo?' });
  const refused = await led([run('refuses'), run('refuses'), run('refuses')], { refuses: { answer: says('No logo was given.', 'refuse') } });
  expect(refused.heard[0]).toContain('of the money and time is used');
  expect([refused.end.outcome.answer?.did, refused.end.outcome.results]).toEqual(['refuse', []]);
  const both = await led([run('both'), call('finish', { pictures: [], say: '' })], { both: { made: made('mug', flat(120), { savedAs: 'mug.jpg' }), answer: says('Which logo?', 'ask') } });
  expect(both.heard[0]).toContain('So neither was done.');
});

it('never drops a saved picture in silence', async () => {
  // Not kept, only saved: it lies here all the same.
  const { end, heard } = await led([run('tea'), run('mug'), call('finish', { pictures: ['mug.jpg'], say: 'Both.' }), call('look', { views: [{ of: 'mug' }, { of: 'tea' }] }), call('finish', { pictures: ['mug.jpg', 'tea.jpg'], say: 'Both.' })], { tea: { made: [raw('tea.jpg', flat(90))] }, mug: { made: made('mug', flat(120), { savedAs: 'mug.jpg' }) } });
  expect(heard[0]).toContain('tea.jpg');
  expect(heard[2]).toContain('Not handed over yet: tea.jpg was saved for the owner, too');
  expect(names(end)).toEqual(['mug.jpg', 'tea.jpg']);
  // The name holds something else by now.
  const { desk } = deskOf(flat(200), (program, files) => { for (const one of made('mug', flat(120), program === 'save' ? { savedAs: 'mug.jpg' } : {})) files.onResult(one); }, 4);
  await desk.run('save');
  expect((await desk.run('keep')).words).toContain('What was saved as mug.jpg before is gone');
});

it('says nothing new to a program of front 3: what it saved and did not keep is no result there, and its words count for nothing', async () => {
  const { desk } = deskOf(flat(200), (_, files) => { files.onResult(raw('tea.jpg', flat(90))); return says('Done.'); }), reply = await desk.run('x');
  expect([reply.answer, desk.saved(), reply.words]).toEqual([undefined, [], expect.stringMatching(/It kept and printed nothing\.$/u)]);
});
