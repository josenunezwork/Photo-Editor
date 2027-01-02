/** What is kept from one run to the next is the very answer, and only for the same pixels, question and tools. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, onTestFinished } from 'vitest';

import type { DeskAnswer, DeskPicture, DeskTools } from '../pydesk/deskToolsPort';
import { withKeptCuts } from './keptCuts';

const photo = (first: number): DeskPicture => ({ width: 2, height: 1, data: Uint8ClampedArray.of(first, 2, 3, 255, 5, 6, 7, 255) }), signal = new AbortController().signal, whole = { words: null, box: null };
function bench(): { readonly cut: (over?: { readonly madeBy?: string | null; readonly name?: string; readonly photo?: DeskPicture; readonly box?: readonly [number, number, number, number] | null; readonly more?: Partial<DeskAnswer> }) => Promise<readonly [DeskAnswer, number]> } {
  const folder = mkdtempSync(join(tmpdir(), 'kept-cuts-'));
  let made = 0;
  onTestFinished(() => { rmSync(folder, { recursive: true, force: true }); });
  return { cut: async ({ box = null, madeBy = 'this code', more = {}, name = 'tools', photo: one = photo(1) } = {}) => {
    // Each time as a new run of the command has them.
    const make = (): Promise<DeskAnswer> => { made += 1; return Promise.resolve({ value: { box: [0, 0, 1, 1], why: 'größer' }, masks: [Uint8Array.of(255, made)], ...more }); };
    const tools: DeskTools = { name, find: make, cutout: make, close: () => undefined }, kept = withKeptCuts(tools, madeBy, join(folder, 'cuts'));
    try { return [await kept.cutout(one, { ...whole, box }, signal), made]; } finally { kept.close(); }
  } };
}

it('gives the next run the same answer, byte for byte, and asks no model for it', async () => {
  const { cut } = bench(), [first] = await cut(), [second, made] = await cut();
  expect([{ value: second.value, masks: second.masks.map((one) => [...one]) }, made]).toEqual([{ value: first.value, masks: first.masks.map((one) => [...one]) }, 1]);
});
it.each([['another photo', { photo: photo(9) }], ['another question', { box: [0, 0, 1, 1] as const }], ['other code', { madeBy: 'changed code' }], ['other tools', { name: 'tools, SAM 3.1' }]])('makes it anew for %s', async (_, other) => {
  const { cut } = bench();
  await cut();
  expect((await cut(other))[1]).toBe(2);
});
it.each([['made without a model that may answer next time', { more: { isPassing: true } }], ['not the answer yet', { more: { isOpen: true } }], ['of code that nobody knows', { madeBy: null }]])('keeps nothing that is %s', async (_, how) => {
  const { cut } = bench();
  await cut(how);
  expect((await cut(how))[1]).toBe(2);
});
