/** The stronger cut-out model in the hidden page: a harmed file is not run, and without Electron nothing is started or fetched. */
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canTestBox } from './boxPort';
import { strongMask } from './deskCutters';
import { isStrongCutterHere, onlySmallerCutter, strongCutterAt } from './strongCutterFiles';

const PHOTO = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4).fill(200) };
const box = vi.hoisted(() => ({ lacks: false }));
vi.mock('./boxPort', async (original) => { const own = await original<typeof import('./boxPort')>(); return { ...own, lacksBox: () => (box.lacks ? 'This needs Electron.' : own.lacksBox()) }; });

let folder = '';
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'desk-cutters-')); vi.stubEnv('GIMPSHOP_MODEL_CACHE', folder); box.lacks = false; });
afterEach(() => { vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });

it('is here only with both of its files, each as long as it should be', () => {
  const [runtime, model] = strongCutterAt();
  for (const [{ byteLength, path }, isHere] of [[runtime, false], [model, true]] as const) { writeFileSync(path, ''); truncateSync(path, byteLength); expect(isStrongCutterHere()).toBe(isHere); }
  // Whoever has the smaller one alone is told by which command and at what size the stronger one comes.
  expect(onlySmallerCutter()).toBe('');
  truncateSync(model.path, model.byteLength - 1);
  expect(isStrongCutterHere()).toBe(false);
  expect(onlySmallerCutter()).toMatch(/`npm run desk:models` brings it \(162 MB, once\)/u);
});

it('starts nothing where Electron is missing, for its own index would fetch it', async () => {
  box.lacks = true;
  await expect(strongMask(PHOTO)).rejects.toThrow('This needs Electron.');
});

describe.runIf(canTestBox())('in the page', () => {
  it('is not run where a file is harmed', async () => {
    for (const { byteLength, path } of strongCutterAt()) { writeFileSync(path, ''); truncateSync(path, byteLength); }
    await expect(strongMask(PHOTO)).rejects.toThrow('is damaged');
  }, 60_000);
});
