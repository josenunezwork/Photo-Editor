/** The larger models on this Mac: each comes only after a yes of its own, whole or not at all, and a harmed one is not run. */
import { mkdtempSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { LARGE_FILL_FILE } from '@/lib/segmentation/largeFillModel';
import { STRONG_MODEL_FILE, STRONG_RUNTIME_FILE } from '@/lib/segmentation/strongCutterModel';

import { largeFillAt, largeFillHere } from './deskLargeFill';
import { bringModels } from './deskModels';
import { isStrongCutterHere } from './strongCutterFiles';

let folder = '';
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'desk-models-')); vi.stubEnv('GIMPSHOP_MODEL_CACHE', folder); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); rmSync(folder, { recursive: true, force: true }); });

it('are fetched only after a yes to each, from their own addresses, and not kept where the bytes are others', async () => {
  const fetched = vi.fn((_url: string | URL | Request, _how?: RequestInit) => Promise.resolve(new Response(new Uint8Array(1024)))), said: string[] = [];
  const bring = (isAgreed: (question: string) => boolean): Promise<boolean> => bringModels({ from: [], isAgreed: (question) => { said.push(question); return Promise.resolve(isAgreed(question)); }, say: (line) => { said.push(line); } });
  vi.stubGlobal('fetch', fetched);
  expect([await bring(() => false), fetched.mock.calls.length]).toEqual([false, 0]);
  expect(said).toEqual([expect.stringMatching(/^The larger fill .* from huggingface\.co \(204 MB\)/u), 'It was not fetched.', expect.stringMatching(/^The stronger cut-out model .* from huggingface\.co and cdn\.jsdelivr\.net \(162 MB\)/u), 'It was not fetched.']);
  await expect(bring((question) => question.includes('fill'))).rejects.toThrow();
  expect(fetched.mock.calls.map(([url, how]) => [url, how?.credentials, how?.body])).toEqual([[LARGE_FILL_FILE.url, 'omit', undefined]]);
  fetched.mockClear();
  await expect(bring((question) => question.includes('cut-out'))).rejects.toThrow();
  expect(fetched.mock.calls.map(([url]) => url)).toEqual([STRONG_MODEL_FILE.url, STRONG_RUNTIME_FILE.url]);
  expect([readdirSync(folder), largeFillHere.isHere(), isStrongCutterHere()]).toEqual([[], false, false]);
});

it('are not taken from a file that is none of theirs, and then nothing is fetched', async () => {
  const other = join(folder, 'other.bin'), isAgreed = vi.fn(() => Promise.resolve(true));
  writeFileSync(other, new Uint8Array(64));
  await expect(bringModels({ from: [other], isAgreed, say: () => undefined })).rejects.toThrow(`This is no file of a model that the desk uses, or it is damaged: ${other}`);
  expect([isAgreed.mock.calls.length, readdirSync(folder)]).toEqual([0, ['other.bin']]);
});

it('are not run where a file is harmed', async () => {
  const { byteLength, path } = largeFillAt();
  writeFileSync(path, '');
  truncateSync(path, byteLength);
  expect(largeFillHere.isHere()).toBe(true);
  await expect(largeFillHere.draw(new Uint8ClampedArray(512 * 512 * 4), new AbortController().signal)).rejects.toThrow('is damaged');
}, 60_000);
