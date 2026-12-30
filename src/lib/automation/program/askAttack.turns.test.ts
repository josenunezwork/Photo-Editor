/** Attacks of lane askattack (29 December 2026): what a person loses, or is told wrongly, between two turns of a writer. Red until mended. */
import { expect, it } from 'vitest';

import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { signsOf } from '@/lib/automation/programBox/seenWords';

import { lookAtOutcome } from './programLook';
import { writeProgram, WriterError, type AskWriter, type WishJob } from './writeProgram';

const good: ProgramBoxOutcome = { results: [], printed: '', answer: { did: 'done', say: 'All 40 photos are on white.', value: null } };
const block = (code: string): string => `\`\`\`js\n${code}\n\`\`\``;
const job = (look: 'never' | 'always', ask: AskWriter, more: Partial<WishJob> = {}): WishJob => ({
  ask, look, lookAt: () => Promise.resolve({ words: 'It ran.\nCareful: one photo is darker than before.', pictures: [] }), page: 'PAGE', pictures: [], run: () => Promise.resolve(good),
  task: { words: 'White, please', about: 'a.jpg: photo', pictures: 0 }, onStep: () => undefined, signal: new AbortController().signal, ...more,
});

// The first program did the work. The second question, whether it is right, gets no answer: signed out, no room left in the plan, two minutes over.
it.each((['never', 'always'] as const).flatMap(look => (['failed', 'timeout', 'too-long'] as const).map(code => [look, code] as const)))('keeps the result that is there when the writer does not answer the next question: look %s, %s', async (look, code) => {
  let asked = 0;
  const ask: AskWriter = () => ((asked += 1) === 1 ? Promise.resolve(block('works()')) : Promise.reject(new WriterError(code)));
  await expect(writeProgram(job(look, ask))).resolves.toMatchObject({ outcome: good });
  expect(asked).toBe(2);
});

it('keeps the first result when the box cannot be opened for the mend', async () => {
  let ran = 0;
  const run = (): Promise<ProgramBoxOutcome> => ((ran += 1) === 1 ? Promise.resolve(good) : Promise.reject(new ProgramBoxError('unavailable')));
  await expect(writeProgram(job('never', () => Promise.resolve(block('works()')), { run }))).resolves.toMatchObject({ outcome: good });
});

// A list for parcels may hold this very line. The app takes it for its own warning, asks the model once more, and tells the person “Contains glass.” as a doubt.
it.each([['in a list it made', { printed: '', results: [{ kind: 'file', name: 'labels.txt', bytes: new TextEncoder().encode('Box 12\nCareful: contains glass.\nBox 13') }] }], ['in what it printed', { printed: 'Careful: contains glass.', results: [] }]] as const)('takes no words of the person\'s files for a warning of its own: %s', async (_where, made) => {
  const port: ProgramBoxPort = { start: () => Promise.reject(new Error('Nothing to look at.')), step: () => Promise.reject(new Error()), end: () => undefined };
  const { words } = await lookAtOutcome({ port, readFile: () => Promise.resolve(null), jpeg: () => Promise.resolve(new Uint8Array()) }, ['labels.csv'], { ...good, ...made });
  expect(signsOf(words)).toEqual([]);
});
