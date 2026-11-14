import { mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { assetPath, atomic, candidate, directory, environmentError, lock } from './storage';

it('refuses asset symlinks outside the selected root and never overwrites a different candidate', async () => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-storage-'));
  await directory(join(root, 'assets'));
  await writeFile(join(root, 'private.png'), 'private');
  await symlink(join(root, 'private.png'), join(root, 'assets', 'escape.png'));
  await expect(assetPath(join(root, 'assets'), 'escape.png')).rejects.toThrow('asset-outside-root');
  const target = join(root, 'candidate.png');
  await candidate(root, target, Buffer.from('original'));
  await candidate(root, target, Buffer.from('original'));
  await expect(candidate(root, target, Buffer.from('different'))).rejects.toThrow('Existing candidate differs');
  expect(await readFile(target, 'utf8')).toBe('original');
});

it('locks one writer, atomically checkpoints and rejects symlinked output directories/files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-state-'));
  const release = await lock(root);
  await expect(lock(root)).rejects.toThrow('locked');
  await release();
  await atomic(root, 'manifest.json', { rows: [] });
  await symlink(join(root, 'manifest.json'), join(root, 'unsafe.json'));
  await expect(atomic(root, 'unsafe.json', {})).rejects.toThrow('Unsafe output file');
  await symlink(root, join(root, 'unsafe-dir'));
  await expect(directory(join(root, 'unsafe-dir'))).rejects.toThrow('Unsafe output directory');
  expect(environmentError(Object.assign(new Error('disk full'), { code: 'ENOSPC' }))).toBe(true);
  expect(environmentError(new Error('bad pixels'))).toBe(false);
});
