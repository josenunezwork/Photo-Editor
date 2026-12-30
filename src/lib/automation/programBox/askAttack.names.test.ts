/** Attacks of lane askattack (29 December 2026): names and sizes on which the kit in the box and the check of the app do not agree. Red until mended. */
import { expect, it } from 'vitest';

import { giveResult, type KitFolder } from './kit/folder';
import { checkResultHead, packBoxFrame, PROGRAM_BOX_LIMITS, ProgramBoxResults } from './programBox';
import { runProgramInBox, type Answer } from './programBoxRun';

const folderOf = (...names: string[]): KitFolder => ({ names, open: null, results: [], read: () => Promise.resolve(null), readLayer: () => Promise.resolve(new Uint8Array()), letters: () => null, print: () => undefined });
const text = (name: string) => ({ kind: 'file' as const, name, bytes: new Uint8Array(1) });
const isRefused = (work: () => unknown): boolean => { try { work(); return false; } catch { return true; } };

// The box says yes, the program ends with “Done”, and then the app throws away every result of the run.
it.each([['two spaces', 'Mail  box.csv'], ['two spaces in a folder', 'Lockers  2026/prices.csv'], ['a line separator', 'Mail\u2028box.csv']])('takes each name that the box took: %s', (_what, name) => {
  expect(isRefused(() => giveResult(folderOf(), text(name), /./u, ''))).toBe(false);
  expect(() => checkResultHead({ kind: 'file', name }, 1)).not.toThrow();
});

it('holds no name to be good on one side only, whatever sign stands in it', () => {
  const apart: string[] = [];
  for (let code = 1; code < 0x3000; code += 1) {
    const name = `a${String.fromCharCode(code)}b.csv`;
    if (code !== 0x2f && isRefused(() => giveResult(folderOf(), text(name), /./u, '')) !== isRefused(() => checkResultHead({ kind: 'file', name }, 1))) apart.push(code.toString(16));
  }
  expect(apart).toEqual([]);
});

// A Mac takes all of these. Four hundred photos and one of these names: the program stops there and nothing of the others is left.
it.each(['Locker 24".jpg', 'Size 3:4.jpg', 'New? box.jpg', 'Best*.jpg'])('lets a copy keep the name of a given file: %s', (name) => {
  expect(() => giveResult(folderOf(name), { kind: 'picture', name: `white/${name}`, width: 1, height: 1, quality: null, bytes: new Uint8Array(4) }, /./u, '')).not.toThrow();
});

it('takes no layer from a program that was handed files and no open photo', async () => {
  const say = (header: object, bytes?: Uint8Array): Promise<Answer> => Promise.resolve({ frame: packBoxFrame(header, bytes), failed: null });
  const port = {
    start: () => say({ say: 'result', at: 0, length: 4, result: { kind: 'layer', name: 'Paid', left: 0, top: 0, width: 1, height: 1, opacity: 1 } }, new Uint8Array(4)),
    step: () => say({ say: 'done', answer: { did: 'done', say: 'Your list is sorted.' } }), end: () => undefined,
  };
  await expect(runProgramInBox(port, { folder: { files: ['prices.csv'], open: null }, program: '', readFile: () => Promise.resolve(null) })).rejects.toMatchObject({ code: 'result' });
});

// 41 Photoshop files of 50 MB. Results that left the box count nothing there, so the kit promises room, and the app refuses the 41st: all are lost.
it('takes from the box what the box says there is room for', () => {
  const size = 50 * 1024 * 1024, results = new ProgramBoxResults([]), folder = folderOf(), many = Math.floor(PROGRAM_BOX_LIMITS.resultBytes / size);
  // As if so many lay in the app already: filling two gigabytes here would prove no more.
  Reflect.set(results, 'total', many * size);
  for (let at = 0; at < many; at += 1) giveResult(folder, { kind: 'photoshop', name: `copy-${String(at)}.psd`, notes: [], bytes: new Uint8Array() }, /./u, '');
  expect(() => giveResult(folder, { kind: 'photoshop', name: 'last.psd', notes: [], bytes: new Uint8Array(size) }, /./u, '')).not.toThrow();
  expect(() => results.add({ say: 'result', at: 0, length: size, result: { kind: 'photoshop', name: 'last.psd', notes: [] } }, new Uint8Array(PROGRAM_BOX_LIMITS.pieceBytes))).not.toThrow();
});
