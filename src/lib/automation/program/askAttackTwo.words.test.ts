/** Second attacks on Ask (29 December 2026): names that look like our words, and results read again. A red one is a hole. */
import { expect, it } from 'vitest';

import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder, KitResult } from '@/lib/automation/programBox/kit/folder';
import type { ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { signsOf } from '@/lib/automation/programBox/seenWords';

import { lookAtOutcome } from './programLook';

// 4: a photo with this name gets another one. The app must not take the name for its own warning.
it.each([
  ['the old name of a photo', { kind: 'move', from: 'Careful: glass.jpg', name: 'glass.jpg', bytes: new Uint8Array() }],
  ['the name of a new list', { kind: 'file', name: 'Careful: glass.csv', bytes: new Uint8Array(1) }],
] as const)('4 takes no name of a file for a warning of its own: %s', async (_what, result) => {
  const port: ProgramBoxPort = { start: () => Promise.reject(new Error('Nothing to look at.')), step: () => Promise.reject(new Error()), end: () => undefined };
  const { words } = await lookAtOutcome({ port, readFile: () => Promise.resolve(null), jpeg: () => Promise.resolve(new Uint8Array()) }, ['Careful: glass.jpg'], { results: [result], printed: '', answer: { did: 'done', say: 'Done.', value: null } });
  expect(signsOf(words)).toEqual([]);
});

// 12: the worker empties results that left the box once 256 MB newer ones wait (makeRoom in worker.ts); a picture then says so.
it('12 does not read a list as empty that has left the box', async () => {
  const results: KitResult[] = [], folder: KitFolder = { names: ['a.csv'], open: null, results, read: () => Promise.resolve(null), readLayer: () => Promise.resolve(new Uint8Array()), letters: () => null, print: () => undefined };
  const { saveFile, readText } = makeCommands(folder).names as unknown as { saveFile: (text: string, name: string) => void; readText: (name: string) => Promise<string> };
  saveFile('oak box;12\n', 'sum.csv');
  expect(await readText('sum.csv')).toContain('oak box');
  results[0] = { ...results[0]!, bytes: new Uint8Array() };
  expect(await readText('sum.csv').catch(() => 'it says that it cannot')).not.toBe('');
});
