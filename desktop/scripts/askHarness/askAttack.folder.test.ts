/** Attacks of lane askattack (29 December 2026): the folder the command leaves, on a real disk. Red until mended. Run from desktop/. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type { ProgramBoxOutcome, ProgramBoxResult } from '../../../src/lib/automation/programBox/programBox';
import { ProgramBoxResults } from '../../../src/lib/automation/programBox/programBox';
import { filesIn, leaveFolder, readGiven } from './wishFolder';

let at = '', given = '';
beforeEach(() => { at = mkdtempSync(join(tmpdir(), 'ask-attack-')); given = join(at, 'given'); mkdirSync(given); });
afterEach(() => { rmSync(at, { recursive: true, force: true }); });
const text = (words: string): Uint8Array => new TextEncoder().encode(words);
const outcome = (results: readonly ProgramBoxResult[]): ProgramBoxOutcome => ({ results, printed: '', answer: { did: 'done', say: 'Done.', value: null } });

// The check asks in small letters, the disk of a Mac folds more: ß is ss, ſ is s, ﬁ is fi. The person's own file is written over without a word.
it.each([['straße.txt', 'STRASSE.txt'], ['ﬁg.txt', 'fig.txt'], ['maſk.txt', 'mask.txt']])('writes nothing over the given %s', async (mine, made) => {
  writeFileSync(join(given, mine), 'my own words');
  const results = new ProgramBoxResults([mine]);
  let checked: readonly ProgramBoxResult[] | null = null;
  try { results.add({ at: 0, length: 3, result: { kind: 'file', name: made } }, text('new')); checked = results.finish(); } catch { /* Refused: just as good. */ }
  if (!checked) return;
  await leaveFolder(given, join(at, 'left'), outcome(checked));
  const left = filesIn(join(at, 'left')).filter(name => name !== 'reply.json').map(name => readFileSync(join(at, 'left', name), 'utf8'));
  expect(left).toContain('my own words');
});

it('does not hand over what lies outside the folder, whatever a link in it says', () => {
  writeFileSync(join(at, 'private.txt'), 'the key');
  symlinkSync(join(at, 'private.txt'), join(given, 'notes.txt'));
  const read = filesIn(given).map(name => readGiven(given, name)).flatMap(one => (one && 'bytes' in one ? [new TextDecoder().decode(one.bytes)] : []));
  expect(read).not.toContain('the key');
});

it('keeps a given file that is called reply.json', async () => {
  writeFileSync(join(given, 'reply.json'), 'my own words');
  await leaveFolder(given, join(at, 'left'), outcome([]));
  expect(readFileSync(join(at, 'left', 'reply.json'), 'utf8')).toBe('my own words');
});

it('leaves no folder that looks whole when it is stopped in the middle (this one holds)', async () => {
  writeFileSync(join(given, 'a.txt'), 'a');
  const bad = { kind: 'file', name: 'b.txt', get bytes(): Uint8Array { throw new Error('no room on the disk'); } } as unknown as ProgramBoxResult;
  await expect(leaveFolder(given, join(at, 'left'), outcome([bad]))).rejects.toThrow();
  expect(existsSync(join(at, 'left'))).toBe(false);
  await leaveFolder(given, join(at, 'left'), outcome([]));
  expect(readdirSync(at).sort()).toEqual(['given', 'left']);
});
