/** The larger fill on this Mac: it comes only after a yes, whole or not at all, and a harmed one is not run. */
import { mkdtempSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { LARGE_FILL_FILE } from '@/lib/segmentation/largeFillModel';

import { largeFillAt, largeFillHere } from './deskLargeFill';
import { bringLargeFill } from './deskModels';

let folder = '';
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'desk-models-')); vi.stubEnv('GIMPSHOP_MODEL_CACHE', folder); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); rmSync(folder, { recursive: true, force: true }); });

it('is fetched only after a yes, from the one address, and not kept where the bytes are others', async () => {
  const fetched = vi.fn((_url: string | URL | Request, _how?: RequestInit) => Promise.resolve(new Response(new Uint8Array(1024)))), said: string[] = [], bring = (isAgreed: boolean): Promise<boolean> => bringLargeFill({ from: null, isAgreed: (question) => { said.push(question); return Promise.resolve(isAgreed); }, say: (line) => { said.push(line); } });
  vi.stubGlobal('fetch', fetched);
  expect([await bring(false), fetched.mock.calls.length]).toEqual([false, 0]);
  expect(said).toEqual([expect.stringContaining('huggingface.co (204 MB)'), 'Nothing was fetched.']);
  await expect(bring(true)).rejects.toThrow();
  const [[url, how]] = fetched.mock.calls as [[string, RequestInit]];
  expect([url, how.credentials, how.body]).toEqual([LARGE_FILL_FILE.url, 'omit', undefined]);
  writeFileSync(join(folder, 'other.bin'), new Uint8Array(64));
  await expect(bringLargeFill({ from: join(folder, 'other.bin'), isAgreed: () => Promise.reject(new Error('Nothing is fetched.')), say: () => undefined })).rejects.toThrow('not the large fill model');
  expect([readdirSync(folder), largeFillHere.isHere()]).toEqual([['other.bin'], false]);
});

it('is not run where its file is harmed', async () => {
  const { byteLength, path } = largeFillAt();
  writeFileSync(path, '');
  truncateSync(path, byteLength);
  expect(largeFillHere.isHere()).toBe(true);
  await expect(largeFillHere.draw(new Uint8ClampedArray(512 * 512 * 4))).rejects.toThrow('is damaged');
}, 60_000);
