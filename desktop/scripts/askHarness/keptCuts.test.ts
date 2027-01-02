/** What is kept from one run to the next is the very answer, and only for the same pixels, question and tools. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, onTestFinished } from 'vitest';

import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';

import type { DeskAnswer, DeskPicture, DeskTools } from '../pydesk/deskToolsPort';
import { cutsIdentity, withKeptCuts } from './keptCuts';

const photo = (first: number): DeskPicture => ({ width: 2, height: 1, data: Uint8ClampedArray.of(first, 2, 3, 255, 5, 6, 7, 255) }), signal = new AbortController().signal, whole = { words: null, box: null };
function bench(): { readonly folder: string; readonly cut: (over?: { readonly madeBy?: string | null; readonly name?: string; readonly photo?: DeskPicture; readonly box?: readonly [number, number, number, number] | null; readonly words?: string | null; readonly more?: Partial<DeskAnswer> }) => Promise<readonly [DeskAnswer, number]> } {
  const folder = mkdtempSync(join(tmpdir(), 'kept-cuts-'));
  let made = 0;
  onTestFinished(() => { rmSync(folder, { recursive: true, force: true }); });
  return { folder, cut: async ({ box = null, madeBy = 'this code', more = {}, name = 'tools', photo: one = photo(1), words = null } = {}) => {
    // Each time as a new run of the command has them.
    const make = (): Promise<DeskAnswer> => { made += 1; return Promise.resolve({ value: { box: [0, 0, 1, 1], why: words ? `It may be “${words}”.` : 'größer' }, masks: [Uint8Array.of(255, made)], ...more }); };
    const tools: DeskTools = { name, find: make, cutout: make, close: () => undefined }, kept = withKeptCuts(tools, madeBy, join(folder, 'cuts'));
    try { return [await kept.cutout(one, { ...whole, box, words }, signal), made]; } finally { await kept.close(); }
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
it.each([['made without a model that may answer next time', { more: { isPassing: true } }], ['not the answer yet', { more: { isOpen: true } }], ['of code that nobody knows', { madeBy: null }], ['asked with words of the person', { words: 'the secret label' }]])('keeps nothing that is %s', async (_, how) => {
  const { cut, folder } = bench();
  await cut(how);
  expect((await cut(how))[1]).toBe(2);
  expect(existsSync(join(folder, 'cuts'))).toBe(false);
});
it('keeps the store inside its cap when closed', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kept-cap-')), cuts = join(folder, 'cuts'), cap = { most: 50_000, least: 40_000, each: 5_000 };
  onTestFinished(() => { rmSync(folder, { recursive: true, force: true }); });
  const noise = (n: number): Uint8Array => createHash('shake256', { outputLength: 6000 }).update(`${n}`).digest();
  const diskBytes = (): number => readdirSync(cuts).filter((name) => name.endsWith('.answer')).reduce((sum, name) => sum + Math.ceil(statSync(join(cuts, name)).size / 4096) * 4096, 0);
  const tools: DeskTools = { name: 'tools', find: () => Promise.resolve({ value: {}, masks: [] }), cutout: (one) => Promise.resolve({ value: { id: one.data[0] }, masks: [noise(one.data[0]!)] }), close: () => undefined };
  const kept = withKeptCuts(tools, 'code', cuts, cap);
  for (let n = 0; n < 10; n += 1) await kept.cutout(photo(n), whole, signal);
  await kept.close();
  expect(diskBytes()).toBeLessThanOrEqual(cap.most);
  expect(diskBytes()).toBeGreaterThan(0);
});
it('changes the code and model print when the code, usual cutter, SAM checkpoint, or native runner changes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'kept-id-')), app = join(folder, 'app'), cacheA = join(folder, 'cacheA'), cacheB = join(folder, 'cacheB'), engA = join(folder, 'engA.json'), engB = join(folder, 'engB.json'), ckptA = join(folder, 'a.pt'), ckptB = join(folder, 'b.pt');
  onTestFinished(() => { rmSync(folder, { recursive: true, force: true }); });
  for (const dir of [app, cacheA, cacheB]) mkdirSync(dir, { recursive: true });
  writeFileSync(ckptA, 'a'); writeFileSync(ckptB, 'bb');
  writeFileSync(engA, JSON.stringify({ 'sam31-checkpoint': ckptA, 'sam31-code-root': folder, 'sam31-python': process.execPath }));
  writeFileSync(engB, JSON.stringify({ 'sam31-checkpoint': ckptB, 'sam31-code-root': folder, 'sam31-python': process.execPath }));
  const usualPath = join(cacheB, SALIENT_OBJECT_MODEL.fileName);
  writeFileSync(usualPath, ''); truncateSync(usualPath, SALIENT_OBJECT_MODEL.byteLength);
  const baseEnv: NodeJS.ProcessEnv = { GIMPSHOP_MODEL_CACHE: cacheA, GIMPSHOP_ENGINE_SETTINGS: engA };
  const [base, otherCode, withUsual, otherSam, nativeOn] = await Promise.all([
    cutsIdentity({ app, code: 'code-1', env: baseEnv }),
    cutsIdentity({ app, code: 'code-2', env: baseEnv }),
    cutsIdentity({ app, code: 'code-1', env: { ...baseEnv, GIMPSHOP_MODEL_CACHE: cacheB } }),
    cutsIdentity({ app, code: 'code-1', env: { ...baseEnv, GIMPSHOP_ENGINE_SETTINGS: engB } }),
    cutsIdentity({ app, code: 'code-1', env: { ...baseEnv, GIMPSHOP_OBJECT_MODEL_NATIVE: 'on', GIMPSHOP_OBJECT_MODEL_NATIVE_PYTHON: process.execPath } }),
  ]);
  expect(new Set([base, otherCode, withUsual, otherSam, nativeOn]).size).toBe(5);
  expect(await cutsIdentity({ app, code: undefined, env: baseEnv })).toBeNull();
});
