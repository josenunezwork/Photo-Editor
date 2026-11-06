import { afterEach, expect, it } from 'vitest';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { complete } from './io';

const temporary: string[] = [];
afterEach(async () => { for (const root of temporary.splice(0)) await rm(root, { recursive: true, force: true }); });
async function folder() {
  const path = await mkdtemp(join(await realpath(tmpdir()), 'campaign-complete-')); temporary.push(path);
  const { dev, ino } = await lstat(path); return { path, dev, ino };
}
it('retracts an owned marker when validation fails or edits its bytes in place', async () => {
  const root = await folder(), path = join(root.path, 'COMPLETE.json');
  await expect(complete(root, { version: 1 }, async () => { throw new Error('final-fence'); })).rejects.toThrow('final-fence');
  await expect(readFile(path)).rejects.toThrow();
  await expect(complete(root, { version: 1 }, async () => { await writeFile(path, '{"version":2}\n'); })).rejects.toThrow('completion-marker-changed');
  await expect(readFile(path)).rejects.toThrow();
});
it('preserves a replacement marker and refuses an existing marker', async () => {
  const root = await folder(), path = join(root.path, 'COMPLETE.json');
  await expect(complete(root, { version: 1 }, async () => {
    await rename(path, join(root.path, 'owned-marker'));
    await writeFile(path, 'replacement');
    throw new Error('final-fence');
  })).rejects.toThrow('final-fence');
  expect(await readFile(path, 'utf8')).toBe('replacement');
  await expect(complete(root, { version: 1 }, async () => {})).rejects.toThrow();
  expect(await readFile(path, 'utf8')).toBe('replacement');
});
it('preserves a replacement output directory when final validation fails', async () => {
  const root = await folder(), moved = root.path + '-moved'; temporary.push(moved);
  await expect(complete(root, { version: 1 }, async () => {
    await rename(root.path, moved); await mkdir(root.path);
    await writeFile(join(root.path, 'COMPLETE.json'), 'replacement');
    throw new Error('final-fence');
  })).rejects.toThrow('final-fence');
  expect(await readFile(join(root.path, 'COMPLETE.json'), 'utf8')).toBe('replacement');
});
