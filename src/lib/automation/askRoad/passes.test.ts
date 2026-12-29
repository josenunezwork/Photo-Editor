import { expect, it, vi } from 'vitest';

import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import type { CutOut, Imagine } from './contract';
import { darker, photos, run, thing } from './kitRun.harness';
import { newMemory, NotDrawnYet, NotSent, runInPasses, type PassJob } from './passes';

const job = (over: Partial<PassJob> = {}): PassJob & { cutOut: ReturnType<typeof vi.fn<CutOut>>; imagine: ReturnType<typeof vi.fn<Imagine>> } => ({
  wish: 'Take the hand away', run, photo: (name: string) => Promise.resolve(photos[name] ?? null), memory: newMemory(), ports: {} as PassJob['ports'], signal: new AbortController().signal,
  cutOut: vi.fn(thing), imagine: vi.fn(darker), ...over,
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

it('asks a busy tool again, and says a refusal to the program', async () => {
  let n = 0;
  const mine = job({ cutOut: vi.fn<CutOut>((...all) => { n += 1; return n === 1 ? Promise.reject(new NotSent('busy')) : thing(...all); }) });
  await runInPasses(`const photo = await readPicture('a.jpg'), done = ${CUT}; ${END}`, mine);
  expect(n).toBe(2);
  const wrong = job({ cutOut: vi.fn<CutOut>(() => Promise.resolve({ ok: false, usd: 0, say: 'It is cut off.' })) });
  await expect(runInPasses(`const photo = await readPicture('a.jpg'), done = ${CUT}; ${END}`, wrong)).rejects.toMatchObject({ detail: 'It is cut off.' });
  expect(wrong.cutOut).toHaveBeenCalledTimes(1);
});
