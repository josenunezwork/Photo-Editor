import { describe, expect, it, vi } from 'vitest';

import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { WALK_PAGE } from '@/lib/automation/askLook/look';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { GOALS_PAGE } from './goals';
import { takeLoop, takeOneFirst, type LoopJob } from './loop';
import { newMemory, printOf, type Step } from './passes';
import type { AskRecord } from './record';

const WISH = 'Cut the jar out, set it straight, and put it on plain white, 60 by 60, as jar.png';
const GOALS = JSON.stringify({ points: [
  { what: 'The jar with its lid is cut out whole.', work: 'thing', check: {} }, { what: 'The jar stands straight.', work: 'thing', check: {} },
  { what: 'It is on plain white, 60 by 60, called jar.png.', work: 'picture', check: { size: [60, 60], name: 'jar.png', ground: '#ffffff' } },
] });
/** A dark block in the middle of a ground. */
const block = (size: number, ground: readonly number[], light = 40): Pixels => ({ width: size, height: size, data: Uint8ClampedArray.from({ length: size * size * 4 }, (_, n) => { const p = n >> 2, x = p % size, y = Math.floor(p / size), isIn = x > size * 0.3 && x < size * 0.7 && y > size * 0.2 && y < size * 0.9; return isIn ? (n % 4 === 3 ? 255 : light + (x * 5 + y * 3) % 20) : ground[n % 4]!; }) });
const CLEAR = [0, 0, 0, 0], WHITE = [255, 255, 255, 255], PHOTO = block(90, [150, 140, 130, 255]);
const shown = (name: string, { data, height, width }: Pixels): ProgramBoxOutcome => ({ printed: '', answer: { did: 'done', say: `${name} is there.`, value: null }, results: [{ kind: 'picture', name, width, height, quality: null, bytes: new Uint8Array(data) }] });

/** Programs are only names here: `gives` says what each of them makes. `faults`: what whoever looks at the whole sees missing, look by look. */
function job(gives: Record<string, ProgramBoxOutcome>, writes: string[], faults: readonly (string | null)[] = [], over: Partial<LoopJob> = {}, goals = GOALS) {
  const pictures = new Map<string, Pixels>(), records: AskRecord[] = [], made = new Map<string, Pixels>(), ran: { readonly program: string; readonly files: readonly string[] }[] = [];
  let looks = -1;
  const write = vi.fn<LoopJob['write']>(() => { const text = writes.shift(); return text === undefined ? Promise.reject(new Error('The writer was asked once too often.')) : Promise.resolve(text === 'KEEP' ? text : `\`\`\`js\n${text}\n\`\`\``); });
  const ask = vi.fn((question: ModelAsk) => {
    if (question.page === GOALS_PAGE) return Promise.resolve({ usd: 0, ms: 1, text: goals });
    if (question.page === WALK_PAGE) looks += 1;
    const fine = { see: 'x', ok: true }, fault = question.page === WALK_PAGE ? faults[looks] ?? null : null;
    return Promise.resolve({ usd: 0, ms: 1, text: JSON.stringify({ asked: [fault === null ? fine : { what: fault, see: fault, ok: false }], stands: [], whole: [fine], first: fine, faults: [], pieces: Array.from({ length: 12 }, (_, n) => ({ n: n + 1, see: 'x', fault: 'none', flaw: 'none', where: '', sure: 9 })), close: Array.from({ length: Number(/(\d+) close-up/u.exec(question.words)?.[1] ?? 0) }, () => fine) }) });
  });
  const mine: LoopJob = {
    wish: WISH, files: ['a.jpg'], lists: '', page: 'THE PAGE', task: { words: WISH, about: 'a.jpg: photo', pictures: 1 }, pictures: [{ jpeg: new Uint8Array(1), width: 90, height: 90 }],
    made, seen: (names) => Promise.resolve({ words: names.join(', '), pictures: [] }),
    desk: { put: async (picture) => { const print = await printOf(picture); pictures.set(print, picture); return print; }, get: (print) => Promise.resolve(pictures.get(print) ?? null), save: (record) => { records.push(structuredClone(record)); return Promise.resolve(); } },
    run: (program, _tools, files) => { ran.push({ program, files }); return Promise.resolve(gives[program.trim()]!); }, photo: () => Promise.resolve(PHOTO), ports: { ask, cutout: vi.fn() } as never, cutOut: vi.fn(), imagine: vi.fn(), signal: new AbortController().signal,
    write, glance: () => Promise.resolve({ words: 'It answered.', pictures: [] }), look: 'always', jpeg: () => Promise.resolve(new Uint8Array(2)), onStage: () => undefined, agree: () => Promise.resolve(false), ...over,
  };
  return { mine, ran, records, write };
}
const promptOf = (write: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }, n: number): string => String(write.mock.calls[n]![0]);
const CUT = shown('jar.png', block(80, CLEAR)), BETTER = shown('jar whole.png', block(80, CLEAR, 60)), LAID = shown('jar.png', block(60, WHITE)), AGAIN = shown('jar.png', block(60, WHITE, 60));

describe('the loop of a wish with several steps', () => {
  it('makes the things first, saves them, and goes on from what was saved and not from the photo', async () => {
    const { mine, ran, records, write } = job({ cut: CUT, lay: LAID }, ['cut', 'lay']), { outcome, record } = await takeLoop(mine);
    expect(ran.map(({ files }) => files)).toEqual([['a.jpg'], ['jar.png']]);
    expect(promptOf(write, 0)).toContain('A later step makes this, so leave it out:\n- It is on plain white');
    expect(promptOf(write, 1)).toContain('- “jar.png”, 80 × 80');
    expect(record!.end).toEqual({ is: 'whole', say: 'jar.png is there.' });
    expect([outcome.results[0]!.name, outcome.answer!.say]).toEqual(['jar.png', 'jar.png is there.']);
    // Saved at the start, after each step, and at the end.
    expect(records.map(({ now, states }) => [now, states.length])).toEqual([[0, 1], [1, 2], [2, 3], [2, 3]]);
  });

  it('goes back once to before the step that a fault at the end comes from, and gives the better of both', async () => {
    const lid = 'The jar lost its lid, it is not cut out whole', { mine, ran, write } = job({ cut: CUT, lay: LAID, better: BETTER, again: AGAIN }, ['cut', 'lay', 'KEEP', 'KEEP', 'better', 'again'], [null, lid]), { outcome, record } = await takeLoop(mine);
    expect(ran.map(({ files, program }) => [program.trim(), files])).toEqual([['cut', ['a.jpg']], ['lay', ['jar.png']], ['better', ['a.jpg']], ['again', ['jar whole.png']]]);
    const told = write.mock.calls.map(([prompt]) => prompt).find((prompt) => prompt.includes('made once before'))!;
    expect(told).toContain(lid);
    expect(told).toContain('```js\ncut\n```');
    expect(record!.steps.map(({ kind }) => kind)).toEqual(['work', 'work', 'return', 'work', 'work']);
    expect([record!.end!.is, record!.best, record!.states.length]).toEqual(['whole', 4, 5]);
    expect([...outcome.results[0]!.bytes]).toEqual([...AGAIN.results[0]!.bytes]);
  });

  it('sends a step back that speaks of pictures which it did not save', async () => {
    const half: ProgramBoxOutcome = { ...CUT, answer: { did: 'done', say: 'jar.png and lid.png are saved.', value: null } }, both: ProgramBoxOutcome = { ...half, results: [...CUT.results, ...shown('lid.png', block(80, CLEAR, 90)).results] };
    const { mine, ran, write } = job({ half, both, lay: LAID }, ['half', 'both', 'lay']), { record } = await takeLoop(mine);
    expect(ran.map(({ files, program }) => [program.trim(), files])).toEqual([['half', ['a.jpg']], ['both', ['a.jpg']], ['lay', ['jar.png', 'lid.png']]]);
    expect(promptOf(write, 1)).toContain('“lid.png”: named in the answer, but not saved.');
    expect(record!.end!.is).toBe('whole');
  });

  it('does not miss in one saved picture what the other one shows', async () => {
    const plain = shown('jar-plain.png', block(80, CLEAR, 90)), both: ProgramBoxOutcome = { ...CUT, results: [...plain.results, ...CUT.results] };
    const { mine, ran } = job({ both, lay: LAID }, ['both', 'lay'], ['The jar still leans']), { outcome, record } = await takeLoop(mine);
    // No program is written anew for it, and nothing is told.
    expect(ran.map(({ files }) => files)).toEqual([['a.jpg'], ['jar-plain.png', 'jar.png']]);
    expect([record!.states[1]!.holds[1]!.is, record!.end!.is, outcome.answer!.say]).toEqual(['yes', 'whole', 'jar.png is there.']);
  });

  it('takes back at the end what was found wrong in a saved picture and is not there any more', async () => {
    const lean = 'The jar still leans and does not stand straight', { mine, write } = job({ cut: CUT, lay: LAID }, ['cut', 'KEEP', 'KEEP', 'lay'], [lean]), { outcome, record } = await takeLoop(mine);
    expect(record!.states.map(({ holds }) => holds.map(({ is }) => is))).toEqual([['open', 'open', 'open'], ['yes', 'no', 'open'], ['yes', 'yes', 'yes']]);
    expect(promptOf(write, 3)).toContain('of what you do not see, say nothing');
    expect([record!.end!.is, outcome.answer!.say]).toEqual(['whole', 'jar.png is there.']);
  });

  it('goes back also for a saved picture that somebody had doubted before', async () => {
    const lid = 'The jar lost its lid, it is not cut out whole', bad: ProgramBoxOutcome = { printed: '', results: [], answer: { did: 'refuse', say: 'BACK: the lid is gone', value: null } };
    const { mine, ran } = job({ cut: CUT, bad, better: BETTER, again: AGAIN }, ['cut', 'KEEP', 'KEEP', 'bad', 'KEEP', 'better', 'again'], [lid]), { record } = await takeLoop(mine);
    expect(ran.map(({ program }) => program.trim())).toEqual(['cut', 'bad', 'better', 'again']);
    expect(record!.end!.is).toBe('whole');
  });

  it('makes a saved picture anew when the writer of the next step says that it is bad, and believes that once', async () => {
    const bad = (say: string): ProgramBoxOutcome => ({ printed: '', results: [], answer: { did: 'refuse', say: `BACK: ${say}`, value: null } }), { mine, ran, write } = job({ cut: CUT, bad: bad('the lid is cut off'), better: BETTER, again: AGAIN }, ['cut', 'bad', 'KEEP', 'better', 'again']), { record } = await takeLoop(mine);
    expect(ran.map(({ files, program }) => [program.trim(), files])).toEqual([['cut', ['a.jpg']], ['bad', ['jar.png']], ['better', ['a.jpg']], ['again', ['jar whole.png']]]);
    expect([promptOf(write, 1).includes('BACK: what is wrong'), promptOf(write, 3).includes('somebody saw: the lid is cut off'), promptOf(write, 4).includes('BACK: what is wrong')]).toEqual([true, true, false]);
    expect([record!.end!.is, record!.steps.map(({ kind }) => kind)]).toEqual(['whole', ['work', 'return', 'work', 'work']]);
  });

  it('takes an outline drawn by hand only when its writer stands by it after being asked for another cut', async () => {
    const memory = newMemory(), ran: string[] = [], refused = (name: string): never => { memory.steps.set(name, { key: name, tool: 'cutOut', state: 'refused', words: 'the jar', of: 'a.jpg', at: null, made: null, said: 'Its lid is missing.', from: ['a.jpg'], usd: 0, ms: 0 } satisfies Step); throw new ProgramBoxError('program', 'cutOut could not get it'); };
    const run: LoopJob['run'] = (program) => { ran.push(program.trim()); return Promise.resolve().then(() => (program.startsWith('try') ? refused(program) : program.startsWith('traced') ? CUT : LAID)); };
    const { mine, write } = job({}, ['try', 'traced(photo)', 'try again', 'traced(photo, 2)', 'traced(photo, 3)', 'lay'], [], { memory, run }), { record } = await takeLoop(mine);
    expect(ran).toEqual(['try', 'try again', 'traced(photo, 3)', 'lay']);
    expect([0, 1, 2, 3, 4, 5].map((n) => promptOf(write, n).includes('Not `traced` yet'))).toEqual([false, false, true, false, true, false]);
    expect(record!.end!.is).toBe('whole');
  });

  it('makes the whole wish in one, with what was cut out already, when the first step dies of mistakes in its programs', async () => {
    const ran: (readonly [string, readonly string[]])[] = [], run: LoopJob['run'] = (program, _tools, files) => { ran.push([program.trim(), files]); return program.startsWith('slip') ? Promise.reject(new ProgramBoxError('program', 'align is not bottom')) : Promise.resolve(LAID); };
    const { mine } = job({}, ['slip 1', 'slip 2', 'slip 3', 'whole'], [], { run }), { outcome, record } = await takeLoop(mine);
    expect(ran).toEqual([['slip 1', ['a.jpg']], ['slip 2', ['a.jpg']], ['slip 3', ['a.jpg']], ['whole', ['a.jpg']]]);
    expect([outcome.results[0]!.name, record]).toEqual(['jar.png', null]);
    // A box that does not open is no mistake of the writer, and nobody tries again.
    const closed = job({}, ['x', 'y'], [], { run: () => Promise.reject(new ProgramBoxError('unavailable')) });
    await expect(takeLoop(closed.mine)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('gives what is saved when the person allowed no more questions', async () => {
    let asked = 0;
    const { mine } = job({ cut: CUT }, [], [], { write: () => ((asked += 1) === 1 ? Promise.resolve('```js\ncut\n```') : Promise.reject(new WriterError('consent'))) }), { outcome, record } = await takeLoop(mine);
    expect([outcome.results.map(({ name }) => name), record!.end!.is, asked]).toEqual([['jar.png'], 'part', 2]);
    expect(outcome.answer!.say).toContain('It is on plain white, 60 by 60');
  });

  it('says what is missing when the end is not whole', async () => {
    const small = shown('jar.png', block(50, WHITE)), { mine } = job({ cut: CUT, lay: small }, ['cut', 'lay', 'KEEP', 'KEEP', 'KEEP']), { outcome, record } = await takeLoop(mine);
    expect(record!.end!.is).toBe('part');
    expect(outcome.answer!.say).toContain('2 of 3 steps are done. Not done: It is on plain white, 60 by 60, called jar.png. But in the finished files');
  });

  it('does the rest on the photo when something cannot be taken away, and ends there when a cut-out fails', async () => {
    const no: ProgramBoxOutcome = { printed: '', results: [], answer: { did: 'refuse', say: 'It could not be taken away cleanly, so your photo is as it was. The spoon left a crack behind.', value: null } }, goals = (work: string): string => GOALS.replace('"thing"', `"${work}"`).replace('"thing"', `"${work}"`);
    const away = job({ no, lay: LAID }, ['no', 'KEEP', 'lay'], [], {}, goals('away')), end = await takeLoop(away.mine);
    expect(away.ran.map(({ files }) => files)).toEqual([['a.jpg'], ['a.jpg']]);
    expect(promptOf(away.write, 2)).toContain('This could not be done. Leave it as it is');
    expect([end.record!.end!.is, end.outcome.answer!.say]).toEqual(['part', 'jar.png is there. 1 of 3 steps are done. Not done: The jar with its lid is cut out whole. The jar stands straight. It could not be taken away cleanly, so it stays. The spoon left a crack behind.']);
    const thing = job({ no }, ['no', 'KEEP']), { outcome } = await takeLoop(thing.mine);
    expect([thing.ran.length, outcome.answer!.did]).toEqual([1, 'refuse']);
    // Asked again, it is tried again.
    const again = job({ cut: CUT, lay: LAID }, ['cut', 'lay'], [], { record: thing.records.at(-1)! });
    expect((await takeLoop(again.mine)).record!.end!.is).toBe('whole');
  });

  it('goes on after a stop without making a step twice, and begins anew when the photo is another one', async () => {
    const first = job({ cut: CUT }, ['cut']);
    await expect(takeLoop(first.mine)).rejects.toThrow('once too often');
    const record = first.records.at(-1)!, on = job({ lay: LAID }, ['lay'], [], { desk: first.mine.desk, record }), end = await takeLoop(on.mine);
    expect([on.ran.map(({ files }) => files), end.record!.end!.is]).toEqual([[['jar.png']], 'whole']);
    const other = job({ cut: CUT, lay: LAID }, ['cut', 'lay'], [], { desk: first.mine.desk, record, photo: () => Promise.resolve(block(90, [90, 140, 130, 255])) });
    await takeLoop(other.mine);
    expect(other.ran.map(({ program }) => program.trim())).toEqual(['cut', 'lay']);
    const gone = job({ cut: CUT, lay: LAID }, ['cut', 'lay'], [], { record });
    await takeLoop(gone.mine);
    expect(gone.ran.length).toBe(2);
  });
});

describe('in one first', () => {
  const NO: ProgramBoxOutcome = { printed: '', results: [], answer: { did: 'refuse', say: 'I did not make this picture.', value: null } };

  it('asks for no list and makes no steps when one program makes it, or asks back', async () => {
    const { mine, ran, records } = job({ whole: LAID }, ['whole']), { outcome, record } = await takeOneFirst(mine);
    expect([ran.length, records.length, record, outcome.results[0]!.name]).toEqual([1, 0, null, 'jar.png']);
    const back = job({ which: { ...NO, answer: { did: 'ask', say: 'Which jar?', value: null } } }, ['which', 'KEEP']);
    expect([(await takeOneFirst(back.mine)).outcome.answer!.say, back.records.length]).toEqual(['Which jar?', 0]);
  });

  it('goes step by step when it was refused, or died of mistakes in its programs', async () => {
    const no = job({ no: NO, cut: CUT, lay: LAID }, ['no', 'KEEP', 'cut', 'lay']), end = await takeOneFirst(no.mine);
    expect([no.ran.map(({ program }) => program.trim()), end.record!.end!.is, end.outcome.results.length]).toEqual([['no', 'cut', 'lay'], 'whole', 1]);
    const ran: string[] = [], run: LoopJob['run'] = (program) => { ran.push(program.trim()); return program.startsWith('slip') ? Promise.reject(new ProgramBoxError('program', 'align is not bottom')) : Promise.resolve(program.startsWith('cut') ? CUT : LAID); };
    const slips = job({}, ['slip 1', 'slip 2', 'slip 3', 'cut', 'lay'], [], { run });
    expect([(await takeOneFirst(slips.mine)).record!.end!.is, ran]).toEqual(['whole', ['slip 1', 'slip 2', 'slip 3', 'cut', 'lay']]);
  });

  it('gives the first answer when the steps come to nothing, too, and never tries it in one a second time', async () => {
    const no = job({ no: NO, 'not this': { ...NO, answer: { did: 'refuse', say: 'No first step.', value: null } } }, ['no', 'KEEP', 'not this', 'KEEP']), end = await takeOneFirst(no.mine);
    expect([no.ran.length, end.outcome.answer!.say, end.record]).toEqual([2, 'I did not make this picture.', null]);
    // One step is all there is: the list says so, and the answer stays.
    const single = job({ no: NO }, ['no', 'KEEP'], [], {}, JSON.stringify({ points: [{ what: 'The jar is on white.', work: 'picture', check: {} }] }));
    expect([(await takeOneFirst(single.mine)).outcome.answer!.say, single.ran.length]).toEqual(['I did not make this picture.', 1]);
  });
});
