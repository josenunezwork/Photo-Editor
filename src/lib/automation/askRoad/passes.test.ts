import { expect, it, vi } from 'vitest';

import { NoAnswer } from '@/lib/automation/askChain/types';
import { TABLE_FILE } from '@/lib/automation/programBox/kit/setPlan';
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { THE_THING } from '@/lib/automation/programBox/seenWords';

import type { ClearAway, CutOut, Imagine, Thing, Tooled } from './contract';
import { darker, photos, run, thing } from './kitRun.harness';
import { withoutPainter } from './noPainter';
import { cardOf, goingOn, newMemory, NotDrawnYet, runInPasses, type PassJob, type PassPlan } from './passes';

const job = (over: Partial<PassJob> = {}): PassJob & { cutOut: ReturnType<typeof vi.fn<CutOut>>; imagine: ReturnType<typeof vi.fn<Imagine>> } => ({
  wish: 'Take the hand away', run, photo: (name: string) => Promise.resolve(photos[name] ?? null), memory: newMemory(), ports: {} as PassJob['ports'], signal: new AbortController().signal,
  cutOut: vi.fn(thing), imagine: vi.fn(darker), agree: ({ pictures }: PassPlan) => Promise.resolve(pictures.every(({ isAgain }) => !isAgain)), ...over,
} as never);
const CUT = "await cutOut(photo, 'the jar', [5, 5, 40, 40])", END = "savePicture(done, 'new.png'); answer({say: 'x'});";
const middle = (outcome: ProgramBoxOutcome): number => outcome.results[0]!.bytes[0]!;

it('does all cut-outs first and side by side, pays nothing on a stand-in, and runs the program to its end', async () => {
  let at = 0, most = 0;
  const order: string[] = [], slow: CutOut = async (...all) => { order.push('cut'); at += 1; most = Math.max(most, at); await new Promise((done) => { setTimeout(done, 5); }); at -= 1; return thing(...all); };
  const mine = job({ cutOut: vi.fn(slow), imagine: vi.fn<Imagine>((...all) => { order.push('draw'); return darker(...all); }) });
  const outcome = await runInPasses(`const photo = await readPicture('a.jpg'), other = await readPicture('b.jpg'); const jar = ${CUT}, cup = await cutOut(other, 'the cup', [0, 0, 30, 30]); const done = await imagine(photo, 'Take the hand away', {keep: [jar], see: [cup]}); ${END}`, mine);
  expect([order, most, middle(outcome)]).toEqual([['cut', 'cut', 'draw'], 2, 150]);
});

it('draws two pictures of one photo at once, and one of a drawing only when that is there', async () => {
  const mine = job(), rounds: number[] = [];
  mine.imagine.mockImplementation((ask, ...rest) => { rounds.push(ask.photo.data[0]!); return darker(ask, ...rest); });
  const outcome = await runInPasses(`const photo = await readPicture('a.jpg'); const one = await imagine(photo, 'the jar in green'), two = await imagine(photo, 'the jar in navy'); const done = await imagine(one, 'and a cup'); ${END}`.replace('and a cup', 'and the jar in navy green'), mine);
  expect([rounds, middle(outcome)]).toEqual([[200, 200, 150], 100]);
});

it('keeps the good first picture when a second step finds nothing to do in it, and refuses the same on a photo', async () => {
  const same: Imagine = ({ photo, words }, ...rest) => (words.includes('last piece') ? Promise.resolve({ ok: false, isSame: true, usd: 0.05, say: 'imagine: Nothing that was wanted was done.' }) : darker({ photo, words } as never, ...rest));
  const mine = job({ wish: 'Take the hand away, the last piece too', imagine: vi.fn(same) }), outcome = await runInPasses(`const photo = await readPicture('a.jpg'); const first = await imagine(photo, 'Take the hand away'), done = await imagine(first, 'Take the last piece away'); ${END}`, mine);
  expect([mine.imagine.mock.calls.length, middle(outcome), [...mine.memory.steps.values()].map(({ state }) => state)]).toEqual([2, 150, ['done', 'done']]);
  expect(cardOf(mine.memory)).toContain('gave the picture back as it got it');
  await expect(runInPasses(`const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'Take the last piece away'); ${END}`, job({ wish: 'Take the last piece away', imagine: vi.fn(same) }))).rejects.toMatchObject({ detail: expect.stringContaining('Nothing that was wanted was done') });
});

it('remembers every step: the program written again pays only for what is new', async () => {
  const memory = newMemory(), first = job({ memory }), PROGRAM = `const photo = await readPicture('a.jpg'); const jar = ${CUT}; const done = await imagine(photo, 'Take the hand away', {keep: [jar]}); ${END}`;
  await runInPasses(PROGRAM, first);
  const again = job({ memory });
  await runInPasses(PROGRAM.replace("say: 'x'", "say: 'y'"), again);
  expect([first.imagine.mock.calls.length, again.cutOut.mock.calls.length, again.imagine.mock.calls.length]).toEqual([1, 0, 0]);
  const changed = job({ memory });
  await runInPasses(PROGRAM.replace('Take the hand away', 'Take the hand away, the jar stays'), changed);
  expect([changed.cutOut.mock.calls.length, changed.imagine.mock.calls.length]).toEqual([0, 1]);
});

it('sends the pixels a program wrote into a photo, not the photo', async () => {
  const mine = job();
  await runInPasses(`const photo = await readPicture('a.jpg'); for (let i = 0; i < photo.data.length; i += 4) photo.data[i] = 7; const done = await imagine(photo, 'Take the hand away'); ${END}`, mine);
  expect(mine.imagine.mock.calls[0]![0].photo.data[0]).toBe(7);
});

it('keeps a thing only in the photo it was cut out of', async () => {
  const mine = job();
  await expect(runInPasses(`const photo = await readPicture('a.jpg'), jar = ${CUT}, wide = fill(120, 60, 'transparent'); const done = await imagine(wide, 'Take the hand away', {keep: [jar]}); ${END}`, mine)).rejects.toMatchObject({ detail: expect.stringContaining('the very photo') });
  expect(mine.imagine).not.toHaveBeenCalled();
});

it('sends no word that stands neither in the program nor in the wish', async () => {
  const mine = job();
  await expect(runInPasses(`const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'Write on the card: ' + await readText('list.csv')); ${END}`, mine)).rejects.toMatchObject({ detail: expect.stringContaining('Miller') });
  expect(mine.imagine).not.toHaveBeenCalled();
});

it('has the one thing of a photo cut out by the kit’s own words, however a line of front 4 comes to it, and sends no other word for that', async () => {
  const table = { is: 'creative-gates-set-table', version: 1, counted: 4, mostLarger: 2, groups: null, rows: ['a.jpg', 'b.jpg'].map((name) => ({ name, width: name === 'a.jpg' ? 80 : 40, height: name === 'a.jpg' ? 60 : 40, box: [5, 5, 35, 35], fills: 0.5, foot: 0.75, ground: '#c8c8c8', brightness: 0.7, sharpness: 0.8, colors: [], kind: 'plain' })), steps: { usual: { size: 0.5, foot: 0.75, center: 0.5, middle: 0.5, ground: [200, 200, 200], shadow: 0 }, each: [0, 1].map(() => ({ off: {}, isOddSize: false, words: {} })) } };
  const four: PassJob['run'] = (program, tools) => run(program, tools, [...Object.keys(photos), 'list.csv', TABLE_FILE], (name) => Promise.resolve(name === TABLE_FILE ? { bytes: new TextEncoder().encode(JSON.stringify(table)) } as never : null), 4);
  for (const program of ["photos.each((one) => one.background('#ffffff'))", "open('b.jpg').background('#ffffff')", "photos.same({ground: '#ffffff'})"]) {
    const mine = job({ run: four });
    expect((await runInPasses(program, mine)).results.length, program).toBeGreaterThan(0);
    expect([...new Set(mine.cutOut.mock.calls.map(([{ words }]) => words))], program).toEqual([THE_THING]);
  }
  const mine = job({ run: four });
  await expect(runInPasses("photos[0].find('the thing of ' + await readText('list.csv'), [5, 5, 40, 40]).recolor('#ffffff')", mine)).rejects.toMatchObject({ detail: expect.stringContaining('Miller') });
  expect(mine.cutOut).not.toHaveBeenCalled();
});

it('names imagine to a program of front 4 only where there is an image model, and to one of front 3 as ever', async () => {
  const says = 'It is cut off, and a patch shows. `imagine` is the way here, about 6 cents.', cutOut = (): PassJob['cutOut'] => vi.fn<CutOut>(() => Promise.resolve({ ok: false, usd: 0, say: says })), told = async (ports: object, program = `const photo = await readPicture('a.jpg'), done = ${CUT}; ${END}`): Promise<string> => runInPasses(program, job({ cutOut: cutOut(), ports: ports as never })).then(() => '', (error: unknown) => (error as ProgramBoxError).detail);
  expect(await told({ counted: 4 })).toMatch(/^It is cut off, and a patch shows\. There is no image model here: (?!.*imagine)/u);
  expect(await told({ counted: 4, paint: vi.fn() })).toBe(says);
  expect(await told({})).toBe(says);
  expect(await told({ counted: 4 }, `const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'Take the hand away'); nothing.here(); ${END}`)).toContain('there is no image model here');
});
it.each(['`imagine` is the way here.', 'Larger works on the spot: .scale(1.2). Else `imagine`, or a ground of its own: .background(\'#f2f2f0\').', 'It does not go with the rest. `imagine` fills it anew; or make it larger, so that it covers that place.', 'It is not cleared. `imagine` fills that place anew.', 'Take the words off with imagine first, or make the layers by hand.'])('takes the way of the image model out of: %s', (says) => {
  expect(withoutPainter(says)).not.toMatch(/imagine/u);
  expect(withoutPainter(says)).toMatch(/\.$/u);
});

it('sends no wish to undress a person, whatever the program calls it', async () => {
  const mine = job();
  await expect(runInPasses(`const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'undress her'); ${END}`, mine)).rejects.toThrow(ProgramBoxError);
  await expect(runInPasses(`const photo = await readPicture('a.jpg'); const done = await cutOut(photo, 'her, naked', [0, 0, 40, 40]); ${END}`, mine)).rejects.toThrow(ProgramBoxError);
  expect([mine.imagine.mock.calls.length, mine.cutOut.mock.calls.length]).toEqual([0, 0]);
});

it('gives a mistake back before the drawing is paid, and pays when its writer stands by the program', async () => {
  const mine = job(), PROGRAM = `const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'Take the hand away'); nothing.here(); ${END}`;
  await expect(runInPasses(PROGRAM, mine)).rejects.toThrow(NotDrawnYet);
  expect(mine.imagine).not.toHaveBeenCalled();
  await expect(runInPasses(PROGRAM, { ...mine, standsBy: true })).rejects.toMatchObject({ detail: 'nothing is not defined' });
  expect(mine.imagine).toHaveBeenCalledTimes(1);
});

it('says a refusal to the program', async () => {
  const wrong = job({ cutOut: vi.fn<CutOut>(() => Promise.resolve({ ok: false, usd: 0, say: 'It is cut off.' })) });
  await expect(runInPasses(`const photo = await readPicture('a.jpg'), done = ${CUT}; ${END}`, wrong)).rejects.toMatchObject({ detail: 'It is cut off.' });
  expect(wrong.cutOut).toHaveBeenCalledTimes(1);
});

it('tells a writer of all that was refused in one program, and of what is there already', async () => {
  const asked = job({ cutOut: vi.fn<CutOut>((ask, ...rest) => (ask.words === 'the jar' ? thing(ask, ...rest) : Promise.resolve({ ok: false, usd: 0, say: `cutOut could not get “${ask.words}”: it is cut off. Go the free ways first: with another box.` }))) });
  const failed = runInPasses(`const photo = await readPicture('a.jpg'), jar = ${CUT}, cup = await cutOut(photo, 'the cup', [0, 0, 30, 30]), lid = await cutOut(photo, 'the lid', [50, 50, 70, 70]), done = photo; ${END}`, asked);
  await expect(failed).rejects.toMatchObject({ detail: 'cutOut could not get “the cup”: it is cut off. Go the free ways first: with another box.\nRefused in the same program, so change these too, all in one go:\n- cutOut could not get “the lid”: it is cut off.\nDone, and there again for the same words and box: “the jar”.' });
});

/** A tool that pays for its picture, as the real one does. */
const paying: Imagine = async (ask, ports, signal) => { const { usd } = await ports.paint!({ words: ask.words, attempt: 1 } as never, signal); return { ...await darker(ask, ports, signal), usd }; };
const TWO = `const photo = await readPicture('a.jpg'); const one = await imagine(photo, 'the jar in green'), done = await imagine(photo, 'the jar in navy', {at: [5, 5, 40, 40]}); ${END}`;

it('asks the person once before the first picture is paid, for all of them, and tells what was spent', async () => {
  const plans: PassPlan[] = [], spent: number[] = [], paint = vi.fn(() => Promise.resolve({ usd: 0.06 }));
  const mine = job({ imagine: vi.fn(paying), ports: { paint } as never, agree: (plan) => { plans.push(plan); expect(paint).not.toHaveBeenCalled(); return Promise.resolve(true); }, onSpent: (usd) => { spent.push(Math.round(usd * 100)); } });
  await runInPasses(TWO, mine);
  expect(plans.map(({ aboutUsd, mostUsd, pictures }) => [Math.round(aboutUsd * 100), mostUsd, pictures.map(({ at, words }) => [words, at !== null])])).toEqual([[14, 0.5, [['the jar in green', false], ['the jar in navy', true]]]]);
  expect(spent).toEqual([6, 12]);
});

it('tells the program after a no to one more picture that the drawn one is still there, and gives it again for nothing', async () => {
  const paint = vi.fn(() => Promise.resolve({ usd: 0.06 })), agree = vi.fn(() => Promise.resolve(true)), mine = job({ imagine: vi.fn(paying), ports: { paint } as never, agree });
  const one = `const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'the jar in green'); ${END}`;
  await runInPasses(one, mine);
  agree.mockResolvedValue(false);
  await expect(runInPasses(one.replace(END, `const more = await imagine(done, 'the jar in navy'); ${END}`), mine)).rejects.toMatchObject({ detail: expect.stringContaining('no more pictures than are drawn') });
  expect((await runInPasses(one, mine)).results).toHaveLength(1);
  expect([agree.mock.calls.length, paint.mock.calls.length]).toEqual([2, 1]);
});

it('pays nothing after a no, says so to the program, and may ask again with the next sentence', async () => {
  const paint = vi.fn(() => Promise.resolve({ usd: 0.06 })), agree = vi.fn(() => Promise.resolve(false)), mine = job({ imagine: vi.fn(paying), ports: { paint } as never, agree });
  await expect(runInPasses(TWO, mine)).rejects.toMatchObject({ detail: expect.stringContaining('does not want to pay') });
  await expect(runInPasses(TWO, mine)).rejects.toThrow(ProgramBoxError);
  expect([agree.mock.calls.length, paint.mock.calls.length]).toEqual([1, 0]);
  await runInPasses(TWO, { ...mine, memory: goingOn(mine.memory), agree: () => Promise.resolve(true) });
  expect(paint).toHaveBeenCalledTimes(2);
});

it('tells the program when no picture came, and counts what that cost', async () => {
  // One never came; the other did, and cannot be used.
  const memory = newMemory(), paint = vi.fn(() => Promise.reject(Object.assign(paint.mock.calls.length > 1 ? new Error('The reply is blank.') : new NoAnswer('The model gave no picture. It says: no.'), { usd: 0.01 })));
  await expect(runInPasses(TWO, job({ memory, imagine: vi.fn(paying), ports: { paint } as never }))).rejects.toMatchObject({ detail: expect.stringContaining('The model gave no picture') });
  expect([paint.mock.calls.length, Math.round(memory.paid.usd * 100), cardOf(memory).split('\n').length, cardOf(memory).includes('The reply is blank.')]).toEqual([2, 2, 2, true]);
});

/** A cut-out whose edge this Mac cannot find. */
const edging: CutOut = async (ask, ports, signal) => { const { usd } = await ports.paint!({ words: ask.words, attempt: 1 } as never, signal); return { ...await thing(ask, ports, signal), usd } as Awaited<ReturnType<CutOut>>; };
const paid = (): ReturnType<typeof vi.fn> => vi.fn(() => Promise.resolve({ usd: 0.06 }));

it('a yes to one edge lets no other photo and no other words go: each card names all that leaves', async () => {
  const plans: PassPlan[] = [], paint = paid();
  const mine = job({ cutOut: vi.fn(edging), imagine: vi.fn(paying), ports: { paint } as never, agree: (plan) => { plans.push(plan); return Promise.resolve(plans.length === 1); } });
  await expect(runInPasses(`const photo = await readPicture('a.jpg'), other = await readPicture('b.jpg'); const jar = ${CUT}, cup = await cutOut(other, 'the cup', [0, 0, 30, 30]); const done = await imagine(photo, 'Take the hand away', {see: [other]}); ${END}`, mine)).rejects.toMatchObject({ detail: expect.stringContaining('wants no more pictures than are drawn') });
  expect(plans.map(({ pictures }) => pictures.map(({ of, others, tool, words }) => [tool, of, others, words]))).toEqual([
    [['cutOut', 'a.jpg', [], 'the jar'], ['cutOut', 'b.jpg', [], 'the cup']], [['imagine', 'a.jpg', ['b.jpg'], 'Take the hand away']],
  ]);
  expect(paint).toHaveBeenCalledTimes(2);
});

it('names the files behind a picture that the program put together', async () => {
  const plans: PassPlan[] = [], mine = job({ imagine: vi.fn(paying), ports: { paint: paid() } as never, read: () => ['a.jpg', 'b.jpg'], agree: (plan) => { plans.push(plan); return Promise.resolve(true); } });
  await runInPasses(`const photo = await readPicture('a.jpg'), other = await readPicture('b.jpg'); photo.data.set(other.data.subarray(0, 40)); const done = await imagine(photo, 'Take the hand away'); ${END}`, mine);
  expect(plans[0]!.pictures[0]!.of).toBe('a picture made of a.jpg and b.jpg');
});

it('sends no number that came out of a file', async () => {
  const mine = job(), list = "(await readText('list.csv'))";
  await expect(runInPasses(`const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'Write ' + ${list}.charCodeAt(0) * 1001); ${END}`, mine)).rejects.toMatchObject({ detail: expect.stringContaining('77077') });
  expect(mine.imagine).not.toHaveBeenCalled();
});

it('begins no picture that could take the wish past its limit, however many sentences it has', async () => {
  let under = 0, most = 0;
  const paint = vi.fn(async () => { under += 1; most = Math.max(most, under); await new Promise((done) => { setTimeout(done, 5); }); under -= 1; return { usd: 0.1 }; }), memory = newMemory();
  const program = (from: number): string => `const photo = await readPicture('a.jpg'); let done = photo; for (const at of [${[0, 1, 2, 3, 4, 5].map((n) => n + from).join(', ')}]) done = await imagine(photo, 'the jar', {at: [at, 0, 40, 40]}); ${END}`;
  await expect(runInPasses(program(0), job({ memory, imagine: vi.fn(paying), ports: { paint } as never }))).rejects.toMatchObject({ detail: expect.stringContaining('used up') });
  await expect(runInPasses(program(9), job({ memory: goingOn(memory), imagine: vi.fn(paying), ports: { paint } as never }))).rejects.toMatchObject({ detail: expect.stringContaining('used up') });
  expect([memory.paid.usd <= 0.5 + 1e-9, paint.mock.calls.length, most > 1]).toEqual([true, 5, true]);
});

it('asks for no yes to a picture that its limit would refuse right after', async () => {
  for (const [usd, asked] of [[0.42, 0], [0.4, 1]] as const) {
    const memory = newMemory(), paint = paid(), agree = vi.fn(() => Promise.resolve(true));
    Object.assign(memory.paid, { pictures: 5, usd });
    await runInPasses(TWO.replace(/, done = .*?\}\)/u, ', done = one'), job({ memory, imagine: vi.fn(paying), ports: { paint } as never, agree })).catch(() => null);
    expect([agree.mock.calls.length, paint.mock.calls.length]).toEqual([asked, asked]);
  }
});

it('counts nothing for what never left, and a stopped picture once', async () => {
  const memory = newMemory(), ONE = TWO.replace(/, done = .*?\}\)/u, ', done = one'), stop = new AbortController(), spent: number[] = [];
  const refused = vi.fn(() => Promise.reject(Object.assign(new NoAnswer('The engine is not running.'), { usd: 0 })));
  await expect(runInPasses(ONE, job({ memory, imagine: vi.fn(paying), ports: { paint: refused } as never }))).rejects.toMatchObject({ detail: expect.stringContaining('not running') });
  expect(memory.paid).toMatchObject({ pictures: 0, usd: 0 });
  // Stopped while it is drawn: nobody knows its price yet. Asked for again, the engine tells it.
  const left = vi.fn(() => { stop.abort(); return Promise.reject(stop.signal.reason as Error); }), next = goingOn(memory);
  await expect(runInPasses(ONE, job({ memory: next, imagine: vi.fn(paying), signal: stop.signal, ports: { paint: left } as never }))).rejects.toThrow();
  const last = goingOn(next);
  await runInPasses(ONE, job({ memory: last, imagine: vi.fn(paying), ports: { paint: paid() } as never, onSpent: (usd) => { spent.push(Math.round(usd * 100)); } }));
  expect([Math.round(next.paid.usd * 100), spent]).toEqual([7, [6]]);
});

it('ends at once when the photo has changed before a picture leaves, counts none, and lets whoever called know why', async () => {
  for (const by of [undefined, 'agy']) {
    const memory = newMemory(), gone = Object.assign(new Error('changed'), { code: 'changed', usd: 0 }), ONE = TWO.replace(/, done = .*?\}\)/u, ', done = one');
    await expect(runInPasses(ONE, job({ memory, imagine: vi.fn(paying), ports: { paint: () => Promise.reject(gone), by } as never }))).rejects.toBe(gone);
    expect(memory.paid).toMatchObject({ pictures: 0, usd: 0 });
  }
});

it('asks no more once the image model draws nothing for anybody, and asks anew with the next sentence', async () => {
  const memory = newMemory(), spent: number[][] = [], paint = vi.fn(() => Promise.reject(Object.assign(new NoAnswer('The monthly limit is reached.'), { usd: 0, isRefusal: true }))), mine = job({ memory, imagine: vi.fn(paying), ports: { paint } as never, onSpent: (...all) => { spent.push(all); } }), ONE = TWO.replace(/, done = .*?\}\)/u, ', done = one');
  await expect(runInPasses(ONE, mine)).rejects.toMatchObject({ detail: expect.stringContaining('in any words') });
  await expect(runInPasses(ONE.replace('the jar in green', 'the jar in navy'), mine)).rejects.toMatchObject({ detail: expect.stringContaining('monthly limit') });
  expect([paint.mock.calls.length, memory.paid.refusal, memory.paid.usd, spent]).toEqual([1, 'The monthly limit is reached.', 0, [[0, 0]]]);
  expect(goingOn(memory).paid.refusal).toBeNull();
});

it('asks before pictures on the person\'s own plan, too, names no price, says how soft they come back, and counts what was sent', async () => {
  const plans: PassPlan[] = [], spent: number[][] = [], paint = vi.fn(() => (paint.mock.calls.length > 1 ? Promise.reject(new NoAnswer('The engine cannot be reached any more.')) : Promise.resolve({ usd: 0 }))), memory = newMemory();
  const mine = job({ memory, imagine: vi.fn(paying), ports: { paint, by: 'agy' } as never, photo: () => Promise.resolve({ width: 4096, height: 1024, data: new Uint8ClampedArray(4096 * 1024 * 4).fill(255) }), agree: (plan) => { plans.push(plan); expect(paint).not.toHaveBeenCalled(); return Promise.resolve(true); }, onSpent: (...all) => { spent.push(all); } });
  await expect(runInPasses(TWO, mine)).rejects.toThrow();
  expect(plans.map(({ aboutUsd, mostUsd, pictures }) => [aboutUsd, mostUsd, pictures.map(({ sharp }) => sharp)])).toEqual([[0, 0, [0.5, 1]]]);
  expect([spent.at(-1), memory.paid.pictures]).toEqual([[0, 0], 2]);
});

it('tells what was paid apart from what is only guessed', async () => {
  const spent: number[][] = [], paint = vi.fn(() => (paint.mock.calls.length > 1 ? Promise.reject(new NoAnswer('It never came back.')) : Promise.resolve({ usd: 0.06 })));
  await expect(runInPasses(TWO, job({ imagine: vi.fn(paying), ports: { paint } as never, onSpent: (...all) => { spent.push(all.map((usd) => Math.round(usd * 100))); } }))).rejects.toThrow();
  expect(spent.at(-1)).toEqual([6, 7]);
});

it('draws a picture again whose reply was lost, after a yes of its own', async () => {
  const attempts: number[] = [], plans: boolean[] = [], paint = vi.fn(({ attempt }: { attempt: number }) => { attempts.push(attempt); return attempt === 1 ? Promise.reject(Object.assign(new NoAnswer('The reply was lost.'), { usd: 0, isLost: true })) : Promise.resolve({ usd: 0.06 }); });
  await runInPasses(TWO.replace(/, done = .*?\}\)/u, ', done = one'), job({ imagine: vi.fn(paying), ports: { paint } as never, agree: ({ pictures }) => { plans.push(pictures[0]!.isAgain); return Promise.resolve(true); } }));
  expect([attempts, plans]).toEqual([[1, 2], [false, true]]);
});

it('pays nothing when there is nobody to ask', async () => {
  const paint = paid();
  await expect(runInPasses(TWO, job({ imagine: vi.fn(paying), ports: { paint } as never, agree: undefined as never }))).rejects.toThrow();
  expect(paint).not.toHaveBeenCalled();
});

it('names every photo that is in a drawing made from a drawing', async () => {
  const plans: PassPlan[] = [], mine = job({ imagine: vi.fn(paying), ports: { paint: paid() } as never, agree: (plan) => { plans.push(plan); return Promise.resolve(true); } });
  await runInPasses(`const photo = await readPicture('a.jpg'), other = await readPicture('b.jpg'); const one = await imagine(photo, 'Take the hand away', {see: [other]}), done = await imagine(one, 'the jar in navy'); ${END}`, mine);
  expect(plans.map(({ pictures }) => pictures.map(({ of, others }) => [of, others]))).toEqual([[['a.jpg', ['b.jpg']]], [['what imagine made of a.jpg and b.jpg', []]]]);
});

it('sends no number and no word of a file that was taken apart, and lets short words of its own go', async () => {
  const mine = job(), apart = (what: string): string => `const photo = await readPicture('a.jpg'), list = await readText('list.csv'); const done = await imagine(photo, 'Write it on a mug: ' + ${what}); ${END}`;
  for (const what of ["[...String(list.charCodeAt(0) * 1001)].join(' ')", "[...list.trim().slice(0, 6)].join(' ')", "[...list.trim().slice(0, 6)].join('-')"]) await expect(runInPasses(apart(what), mine)).rejects.toMatchObject({ detail: expect.stringContaining('came out of a file') });
  expect(mine.imagine).not.toHaveBeenCalled();
  await runInPasses(apart("'it is 5 by 7 in, no 2'"), mine);
  expect(mine.imagine).toHaveBeenCalledTimes(1);
});

it('pays one outline for one thing, also when a program asks for it twice at once, and with the next sentence, too', async () => {
  const memory = newMemory(), paint = paid(), buys: CutOut = async (ask, ports, signal) => { if (!ports.bought!.of(ask.box, null, ask.words)) { await ports.paint!({ words: ask.words, attempt: 1 } as never, signal); ports.bought!.add({ asked: ask.box, area: ask.box, cover: null, words: ask.words }); } return thing(ask, ports, signal); };
  const program = (one: string, two: string): string => `const photo = await readPicture('a.jpg'); const x = await cutOut(photo, '${one}', [5, 5, 40, 40]), y = await cutOut(photo, '${two}', [4, 4, 41, 41]); const done = x; ${END}`;
  await runInPasses(program('the jar', 'the jar with its lid'), job({ memory, cutOut: vi.fn(buys), ports: { paint } as never }));
  await runInPasses(program('the whole jar', 'the black jar'), job({ memory: goingOn(memory), cutOut: vi.fn(buys), ports: { paint } as never }));
  expect(paint).toHaveBeenCalledTimes(1);
});

it('a line that says `away` may clear a place, though the word `clear` stands nowhere in it', async () => {
  const clear = vi.fn<ClearAway>(({ photo }) => Promise.resolve({ ok: true, made: photo, said: 'clear: 1 place', usd: 0 }));
  await runInPasses("open('a.jpg').away([[5, 5], [40, 6], [22, 40]])", job({ clear }));
  expect(clear).toHaveBeenCalledTimes(1);
});

it('clears a place for nothing before a picture is drawn, on the pixels it is handed, and remembers it', async () => {
  const memory = newMemory(), order: string[] = [], clear = vi.fn<ClearAway>(({ photo }) => { order.push('clear'); const data = photo.data.slice(); data[0] = 9; return Promise.resolve({ ok: true, made: { ...photo, data }, said: 'clear: 1 place', usd: 0 }); });
  const PROGRAM = `const photo = await readPicture('a.jpg'); const bare = await clear(photo, [[5, 5], [40, 6], [22, 40]]); const done = await imagine(bare, 'Take the hand away'); ${END}`;
  const mine = job({ memory, clear, imagine: vi.fn<Imagine>((ask, ...rest) => { order.push(`draw on ${ask.photo.data[0]!.toString()}`); return darker(ask, ...rest); }) });
  await runInPasses(PROGRAM, mine);
  await runInPasses(PROGRAM.replace("say: 'x'", "say: 'y'"), mine);
  expect([order, clear.mock.calls[0]![0].places]).toEqual([['clear', 'draw on 9'], [[5, 5, 40, 6, 22, 40]]]);
});

it('tells of every step that was refused when a program stops at the first', async () => {
  const mine = job({ cutOut: vi.fn<CutOut>(({ words }) => Promise.resolve({ ok: false, usd: 0, say: `No edge round “${words}”.` })) });
  const error: unknown = await runInPasses(`const photo = await readPicture('a.jpg'); const jar = ${CUT}, cup = await cutOut(photo, 'the cup', [50, 5, 90, 40]); const done = jar; ${END}`, mine).catch((one: unknown) => one);
  expect(error).toMatchObject({ code: 'program', detail: expect.stringMatching(/the jar[\s\S]*all in one go:\n- No edge round “the cup”\./u) });
  expect((error as ProgramBoxError).detail.split('the jar')).toHaveLength(2);
});

it('gives an unsure cut back with its warning, and builds nothing on it below the line', async () => {
  const wrong = [{ what: 'missing', left: 6, top: 7, right: 12, bottom: 14, say: 'here' }] as const, unsure = (sure: number): CutOut => async (ask, ports, signal) => { const did = await thing(ask, ports, signal); return did.ok ? { ok: false, isRefused: true, usd: 0, say: 'cutOut could not get it whole', nearly: { thing: did.made, is: 'it', why: 'A piece is missing.', wrong, sure } } : did; };
  const run = async (sure: number) => { const mine = job({ cutOut: vi.fn(unsure(sure)) }), end = await runInPasses(`const photo = await readPicture('a.jpg'), jar = ${CUT}; if (jar.sure !== ${sure} || jar.wrong[0].left !== 6) throw new Error('it does not say how sure it is'); const done = recolor(photo, jar, '#ff0000'); ${END}`, mine).catch((one: unknown) => one); return { end, doubts: [...mine.memory.steps.values()].map(({ doubt, state }) => [state, Boolean(doubt)]) }; };
  const good = await run(0.9), bad = await run(0.4);
  expect(good.doubts).toEqual([['done', true]]);
  expect(bad.end).toMatchObject({ code: 'program', detail: expect.stringMatching(/recolor: “.*” did not come out right: 40 %[\s\S]*Mend it first/u) as string });
});

it('tells the program that nobody has looked at a cut, where that is why it is not sure', async () => {
  const unseen: CutOut = async (ask, ports, signal) => { const did = await thing(ask, ports, signal); return did.ok ? { ok: false, isRefused: true, usd: 0, say: 'no', nearly: { thing: did.made, is: null, why: 'Nobody could say.', wrong: [], sure: 0 } } : did; };
  await expect(runInPasses(`const photo = await readPicture('a.jpg'), done = recolor(photo, ${CUT}, '#ff0000'); ${END}`, job({ cutOut: vi.fn(unseen) }))).rejects.toMatchObject({ detail: expect.stringMatching(/recolor: “.*” cannot be built on: nobody has looked at it/u) as string });
});

it('hands a refused cut over as a mask that keeps its doubt, pays nothing for it, and still refuses the plain cut', async () => {
  const wrong = [{ what: 'missing', left: 6, top: 7, right: 12, bottom: 14, say: 'here' }] as const, paint = vi.fn();
  const refusing: CutOut = async (ask, ports, signal) => { if (ports.paint) await ports.paint({ words: ask.words, attempt: 1 } as never, signal); const did = await thing(ask, ports, signal); return did.ok ? { ok: false, usd: 0, say: 'cutOut could not get it whole', nearly: { thing: did.made, is: 'part', why: 'A piece is missing.', wrong } } : did; };
  const mine = job({ cutOut: vi.fn(refusing), ports: { paint } as never }), rough = CUT.replace(/\)$/u, ', {rough: true})');
  await runInPasses(`const photo = await readPicture('a.jpg'), mask = ${rough}; if (mask.wrong[0]?.left !== 6 || !mask.size) throw new Error('it says nothing of what is wrong'); const done = mask.shrink(1).cut('the jar'); ${END}`, mine);
  expect(paint).not.toHaveBeenCalled();
  expect([...mine.memory.steps.values()].filter(({ doubt }) => doubt)).toHaveLength(1);
  const plain = job({ cutOut: vi.fn(refusing), memory: mine.memory });
  await expect(runInPasses(`const photo = await readPicture('a.jpg'), done = ${CUT}; ${END}`, plain)).rejects.toMatchObject({ detail: expect.stringContaining('could not get it whole') as string });
  // The same refusal again, now known: its mask comes without another cut.
  await runInPasses(`const photo = await readPicture('a.jpg'), done = (${rough}).cut('the jar'); ${END}`, plain);
  expect(plain.cutOut).toHaveBeenCalledTimes(1);
});

/** A cut that is used at once and looked at meanwhile: `comesTo` is what the look says of it. */
const early = (comesTo: (made: Thing) => Promise<Tooled<Thing>>): CutOut => async (ask, ports, signal) => {
  const did = await thing(ask, ports, signal);
  return did.ok && ask.isEarly ? { ...did, sure: comesTo(did.made) } : did;
};
const LONE = `const photo = await readPicture('a.jpg'), jar = ${CUT}; const done = photo; ${END}`;

it('shows what a program made while its cuts are still being looked at, and runs it no second time when they hold', async () => {
  let say = (): void => {}; const order: string[] = [], gate = new Promise<void>((done) => { say = done; }), runs = vi.fn(run);
  const mine = job({ run: runs, cutOut: vi.fn(early(async (made) => { await gate; order.push('looked'); return { ok: true, usd: 0.001, made, said: 'seen', doubt: 'Please look close: a nick.' }; })), onEarly: () => { order.push('shown'); setTimeout(say, 5); return undefined; } });
  await runInPasses(LONE, mine);
  expect([order, runs.mock.calls.length, [...mine.memory.steps.values()].map(({ doubt, sure, usd }) => [doubt, sure, usd])]).toEqual([['shown', 'looked'], 2, [['Please look close: a nick.', undefined, 0.001]]]);
});

it('makes the result again where the look took another way, and stops it where the look refused', async () => {
  const other = (made: Thing): Thing => ({ ...made, pixels: { ...made.pixels, data: made.pixels.data.slice() } }), runs = vi.fn(run), onEarly = vi.fn();
  await runInPasses(LONE, job({ run: runs, onEarly, cutOut: vi.fn(early((made) => Promise.resolve({ ok: true, usd: 0, made: other(made), said: 'the other way' }))) }));
  expect([runs.mock.calls.length, onEarly.mock.calls.length]).toEqual([3, 1]);
  const mine = job({ onEarly, cutOut: vi.fn(early(() => Promise.resolve({ ok: false, isRefused: true, usd: 0.001, say: 'cutOut could not get it whole' }))) });
  await expect(runInPasses(LONE, mine)).rejects.toMatchObject({ detail: expect.stringContaining('could not get it whole') as string });
  expect([...mine.memory.steps.values()].map(({ made, state }) => [state, made])).toEqual([['refused', null]]);
});

it('says of what is shown early whether every cut in it is measured as good, and calls it off only when a look changes one', async () => {
  const told = async (isClean: boolean, isHeld: boolean): Promise<readonly unknown[]> => {
    const drop = vi.fn(), onEarly = vi.fn((_outcome: ProgramBoxOutcome, _isClean: boolean) => drop), cut = early((made) => Promise.resolve({ ok: true, usd: 0, said: 'seen', made: isHeld ? made : { ...made, pixels: { ...made.pixels, data: made.pixels.data.slice() } } }));
    await runInPasses(LONE, job({ onEarly, cutOut: vi.fn<CutOut>(async (...all) => { const did = await cut(...all); return did.ok && isClean ? { ...did, isClean: true } : did; }) }));
    return [onEarly.mock.calls.map(([, clean]) => clean), drop.mock.calls.length];
  };
  expect([await told(true, true), await told(false, true), await told(true, false)]).toEqual([[[true], 0], [[false], 0], [[true], 1]]);
});

it('pays for nothing that hangs on a cut nobody has looked at, and buys an outline only after the look said no', async () => {
  const order: string[] = [], paint = vi.fn(), cutOut = vi.fn<CutOut>(async (ask, ports, signal) => { order.push(`${ask.isEarly ? 'early' : 'looked at'}, ${ports.paint ? 'may buy' : 'buys nothing'}`); return early(async () => { await Promise.resolve(); order.push('refused'); return { ok: false, isRefused: true, usd: 0, say: 'no' }; })(ask, ports, signal); });
  const mine = job({ cutOut, onEarly: vi.fn(), ports: { paint } as never, imagine: vi.fn<Imagine>((...all) => { order.push('drawn'); return darker(...all); }) });
  await runInPasses(`const photo = await readPicture('a.jpg'), jar = ${CUT}; const done = await imagine(photo, 'Take the hand away', {keep: [jar]}); ${END}`, mine);
  expect(order).toEqual(['early, buys nothing', 'refused', 'looked at, may buy', 'drawn']);
});

it('cuts two things whose boxes meet at once when nothing can be bought, and one after the other when an outline may be', async () => {
  let at = 0, most = 0;
  const slow: CutOut = async (...all) => { at += 1; most = Math.max(most, at); await new Promise((done) => { setTimeout(done, 5); }); at -= 1; return thing(...all); }, BOTH = `const photo = await readPicture('a.jpg'), left = ${CUT}, right = await cutOut(photo, 'the cup', [8, 8, 42, 42]); const done = photo; ${END}`;
  await runInPasses(BOTH, job({ cutOut: vi.fn(slow) }));
  const free = most;
  most = 0;
  await runInPasses(BOTH, job({ cutOut: vi.fn(slow), ports: { paint: vi.fn() } as never }));
  expect([free, most]).toEqual([2, 1]);
});

it('forgets with the next sentence a cut that nobody finished looking at', async () => {
  const memory = newMemory();
  await runInPasses(LONE, job({ memory }));
  const [step] = memory.steps.values();
  step!.sure = new Promise(() => undefined);
  expect([memory.steps.size, goingOn(memory).steps.size]).toEqual([1, 0]);
});
