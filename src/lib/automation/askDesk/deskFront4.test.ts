import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { Doubt } from '@/lib/automation/askLook/look';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { outName, type KeptFacts } from '@/lib/automation/programBox/keptNames';
import type { Front, ProgramBoxAnswer, ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { Desk, type DeskFiles, type DeskJob } from './desk';
import { outsideFacts } from './facts';
import { mendHere } from './mendHere';
import { ruled } from './ruled';
import { deskFor } from './stays';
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
async function led(script: readonly Block[][], programs: Readonly<Record<string, Did>>, { doubts = [], photo = flat(200) }: { readonly doubts?: readonly Doubt[]; readonly photo?: Pixels } = {}): Promise<{ readonly end: DeskEnd; readonly heard: string[]; readonly looks: number }> {
  const heard: string[] = [], left = [...script], over = vi.fn(({ one }: { readonly one: { readonly name: string } }) => Promise.resolve({ looked: { name: one.name, doubts, close: { places: [], isPair: false, ground: null } }, now: null }));
  const words = (turn: Turn | undefined): string => (turn?.by === 'desk' ? turn.replies.flatMap(({ said }) => said).flatMap((one) => (one.is === 'words' ? [one.text] : [])).join('\n') : '');
  const end = await takeDesk({
    wish: 'Make it darker', files: ['a.jpg'], lists: '', page: 'page', model: 'small', memory: newMemory(), signal: new AbortController().signal, limits: { usd: 1, ms: 60_000 }, front: 4, things: () => Promise.resolve([]), freshEye: undefined, isCompared: false,
    photo: () => Promise.resolve(photo), cutOut: vi.fn(), imagine: vi.fn(), agree: () => Promise.resolve(false), ports: { cutout: vi.fn(), ask: () => Promise.reject(new Error('nobody')) },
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

/** A large photo, dark but for one light place in its own pixels. */
const LARGE = { width: 2000, height: 1500 }, lit = ([left, top, right, bottom]: readonly [number, number, number, number]): Pixels => { const one = flat(20, LARGE.width, LARGE.height); for (let y = top; y < bottom; y += 1) one.data.fill(255, (y * LARGE.width + left) * 4, (y * LARGE.width + right) * 4); return one; };
const lightAt = ({ data, width }: Pixels, x: number, y: number): number => data[(y * width + x) * 4]!;

it('shows a whole photo as large as a place counts, with a ruler that counts the same', async () => {
  for (const [wide, high, shown] of [[2000, 1500, 1000], [1100, 616, 1000], [300, 200, 300]] as const) {
    const { desk } = deskOf(flat(90, wide, high), () => null, 4), [view] = await desk.first(), whole = { left: 0, top: 0, right: shown, bottom: Math.round(high * shown / wide) };
    expect(view!.shows).toContain(`a.jpg, ${shown.toString()} by ${whole.bottom.toString()} as you see it`);
    // Pixel for pixel the view of a picture that is no larger, with the ruler of its own pixels.
    const small = ruled(flat(90, shown, whole.bottom), whole, shown);
    expect([view!.pixels.width, view!.pixels.height, view!.pixels.data.every((value, at) => Math.abs(value - small.data[at]!) <= 1)]).toEqual([small.width, small.height, true]);
  }
});

it('reads a place to look at, and tells it, as the same place that a line of this photo means', async () => {
  const { desk } = deskOf(lit([1000, 750, 1200, 900]), () => null, 4), { pictures: [view], words } = await desk.look({ of: 'a.jpg', at: [500, 375, 600, 450] });
  expect(view!.shows).toBe('a.jpg, the place [500, 375, 600, 450]');
  expect(words).toContain('[500, 375, 600, 450]');
  // The light place fills the view to its last corner.
  expect([[1, 1], [view!.pixels.width - 72, 1], [1, view!.pixels.height - 23]].map(([x, y]) => lightAt(view!.pixels, x!, y!))).toEqual([255, 255, 255]);
  const today = deskOf(lit([1000, 750, 1200, 900]), () => null);
  expect((await today.desk.look({ of: 'a.jpg', at: [1000, 750, 1200, 900] })).pictures[0]!.shows).toBe('a.jpg, the place [1000, 750, 1200, 900]');
});

it('tells every place that somebody doubts, and what lies outside of the work, in the unit of a line', async () => {
  const doubts: Doubt[] = [{ why: 'a dark spot', place: { box: { left: 1000, top: 750, right: 1200, bottom: 900 }, signs: [], before: null, now: flat(20) } }], photo = flat(200, LARGE.width, LARGE.height);
  const { end, heard } = await led([run('says'), call('finish', { pictures: ['mug.jpg'], say: 'It is right.' })], { says: { made: made('mug', flat(120, LARGE.width, LARGE.height), { savedAs: 'mug.jpg' }), answer: says('Darker.') } }, { doubts, photo });
  expect(heard[0]).toContain('inside [500, 375, 600, 450]: a dark spot');
  expect(heard[0]).not.toContain('1000, 750');
  expect(names(end)).toEqual(['mug.jpg']);
  const was = flat(20, LARGE.width, LARGE.height), now = lit([100, 100, 900, 900]);
  for (let y = 1400; y < 1430; y += 1) now.data.fill(255, (y * LARGE.width + 1800) * 4, (y * LARGE.width + 1830) * 4);
  const placesIn = (words: string): number[] => (/: \[([\d, ]+)\]\. Was/u.exec(words)?.[1] ?? '').split(', ').map(Number), own = placesIn(outsideFacts('result', 'a.jpg', was, now)), seen = placesIn(outsideFacts('result', 'a.jpg', was, now, 4));
  expect(own[0]).toBeGreaterThan(1700);
  // Both are rounded, so they may be one apart.
  expect([seen.length, seen.every((one, n) => Math.abs(one - own[n]! / 2) <= 1)]).toEqual([4, true]);
});

it('tells what was found in the unit, also what was found for the words before these', async () => {
  const cover = new Uint8Array(LARGE.width * LARGE.height), things = [{ cover, box: { left: 200, top: 400, right: 600, bottom: 800 }, color: '#2846aa', partOf: null, isThin: false, others: ['#ffffff'] }];
  for (let y = 400; y < 800; y += 1) cover.fill(255, y * LARGE.width + 200, y * LARGE.width + 600);
  const photo = lit([200, 400, 600, 800]), job = (front?: Front) => ({ files: ['a.jpg'], photo: () => Promise.resolve(photo), signal: new AbortController().signal, things: () => Promise.resolve(things), ...(front ? { front } : {}) } as unknown as DeskJob);
  const first = new Desk(job(4)), found = await first.find();
  expect(found!.words).toContain('inside [100, 200, 300, 400]');
  expect(found!.words).toContain("found[1].recolor('#…'");
  const left = deskFor({ before: photo, left: first.left(photo) }, photo, 'a.jpg');
  expect(left.found!.words).toContain('[200, 400, 600, 800]');
  expect((await new Desk(job(4), left).find())!.words).toContain('inside [100, 200, 300, 400]');
  expect((await new Desk(job(), left).find())!.words).toContain("inside [200, 400, 600, 800]. In it lies other stuff, white #ffffff: found[1].color('#…'");
});
