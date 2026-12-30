/** Attack of lane askattack (29 December 2026): the size and date of odd files, read in the app itself. Red until mended. */
import { expect, it } from 'vitest';

import { packBoxFrame } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type Answer } from '@/lib/automation/programBox/programBoxRun';

import { readProgramBoxFacts } from './programBoxFacts';

const nothing = () => Promise.resolve(null);

// A download that broke off: the reader goes by the name, and looks for a width behind the end of the file.
it.each([0, 1, 7, 21])('tells the size of a Photoshop file of %i bytes', async (length) => {
  await expect(readProgramBoxFacts(new Blob([new Uint8Array(length)]), 'layers.psd', nothing)).resolves.toMatchObject({ bytes: length, width: null, height: null });
});

it('gives no made-up width to a page of words that is only called .psd', async () => {
  await expect(readProgramBoxFacts(new Blob(['<!doctype html><title>404 Not Found</title>']), 'layers.psd', nothing)).resolves.toMatchObject({ width: null, height: null });
});

it('tells the size of tiny files of other kinds (this one holds)', async () => {
  for (const name of ['notes.txt', 'photo.jpg', 'a.webp']) for (const length of [0, 1, 3]) await expect(readProgramBoxFacts(new Blob([new Uint8Array(length)]), name, nothing)).resolves.toMatchObject({ bytes: length });
});

it('tells the size of a file that begins like a photo and ends at once (this one holds)', async () => {
  for (const head of [[0xff, 0xd8], [0x38, 0x42, 0x50, 0x53, 0, 1], [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10], [0x49, 0x49, 0x2a, 0], [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]]) {
    await expect(readProgramBoxFacts(new Blob([Uint8Array.from(head)]), 'a.jpg', nothing), JSON.stringify(head)).resolves.toMatchObject({ bytes: head.length });
  }
});

it('does not end a run over many files because one of them is empty', async () => {
  const files = new Map([['prices.csv', new Blob(['a,b'])], ['empty.psd', new Blob([])]]), asked = [...files.keys()];
  const next = (): Promise<Answer> => { const name = asked.shift(); return Promise.resolve({ frame: packBoxFrame(name ? { say: 'want', facts: name } : { say: 'done', answer: { did: 'done', say: 'Listed.' } }), failed: null }); };
  await expect(runProgramInBox({ start: next, step: next, end: () => undefined }, { folder: { files: [...files.keys()], open: null }, program: '', readFile: nothing, readFacts: name => readProgramBoxFacts(files.get(name)!, name, nothing) })).resolves.toMatchObject({ answer: { say: 'Listed.' } });
});
