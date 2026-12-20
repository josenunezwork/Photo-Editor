import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { planMethodFiles, runMethodFiles } from './methodRun';
import { executeMethodWork } from './methodWorker';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

it('admits the shared list the batch decoder reads (.jpe and any case) plus HEIC, and holds formats it cannot decode', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-formats-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  const source = localMethodPixels();
  const png = encodeRgba8Png({ ...source, data: source.rgba });
  const names = ['a.png', 'b.jpe', 'c.JPEG', 'd.tif', 'e.gif', 'f.heic', 'g.avif'];
  for (const name of names) await writeFile(join(input, name), png);
  const plan = await planMethodFiles({ method: await localMethodFixture(), input, out: join(root, 'out'), sources: names });
  expect(Object.fromEntries(plan.photos.map(photo => [photo.source, photo.reason]))).toEqual({
    'a.png': null, 'b.jpe': null, 'c.JPEG': null, 'f.heic': null,
    'd.tif': 'unsupported-input-format', 'e.gif': 'unsupported-input-format', 'g.avif': 'unsupported-input-format',
  });
});

it('ignores macOS dotfiles, AppleDouble sidecars, and hidden directories in plan and run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-dotfiles-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  const source = localMethodPixels();
  const png = encodeRgba8Png({ ...source, data: source.rgba });
  await writeFile(join(input, 'a.png'), png);
  await writeFile(join(input, '.DS_Store'), 'junk');
  await writeFile(join(input, '._a.jpg'), 'appledouble-not-a-jpeg');
  await mkdir(join(input, '.hidden'));
  await writeFile(join(input, '.hidden', 'b.jpg'), 'hidden-jpg');
  const method = await localMethodFixture();
  const plan = await planMethodFiles({ method, input, out: join(root, 'plan-out') });
  expect(plan).toMatchObject({ count: 1, planned: 1, needsCheck: 0 });
  expect(plan.photos.map(photo => photo.source)).toEqual(['a.png']);
  const receipt = await runMethodFiles({ method, input, out: join(root, 'run-out'), jobs: 1, execute: executeMethodWork });
  expect(receipt).toMatchObject({ count: 1, written: 1, needsCheck: 0 });
  expect(receipt.rows.map(row => row.source)).toEqual(['a.png']);
});

it('refuses holdout and heldout paths in planMethodFiles and runMethodFiles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-heldout-')); roots.push(root);
  const method = await localMethodFixture();
  const source = localMethodPixels();
  const png = encodeRgba8Png({ ...source, data: source.rgba });

  const heldInput = join(root, 'heldout-dir'); await mkdir(heldInput);
  await writeFile(join(heldInput, 'a.png'), png);
  await expect(planMethodFiles({ method, input: heldInput, out: join(root, 'out-1') })).rejects.toThrow(/held-out/u);
  await expect(runMethodFiles({ method, input: heldInput, out: join(root, 'out-2'), jobs: 1, execute: executeMethodWork })).rejects.toThrow(/held-out/u);

  const cleanInput = join(root, 'clean-in'); await mkdir(cleanInput);
  await writeFile(join(cleanInput, 'a.png'), png);
  await expect(planMethodFiles({ method, input: cleanInput, out: join(root, 'holdout-out') })).rejects.toThrow(/held-out/u);
  await expect(runMethodFiles({ method, input: cleanInput, out: join(root, 'holdout-out'), jobs: 1, execute: executeMethodWork })).rejects.toThrow(/held-out/u);

  await writeFile(join(cleanInput, 'holdout-photo.png'), png);
  await expect(planMethodFiles({ method, input: cleanInput, out: join(root, 'out-3') })).rejects.toThrow(/held-out/u);
  await expect(planMethodFiles({ method, input: cleanInput, out: join(root, 'out-4'), sources: ['holdout-photo.png'] })).rejects.toThrow(/held-out/u);
});
