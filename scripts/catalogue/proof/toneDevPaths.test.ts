import { lstat, mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { safeToneDevPath, toneDevDirectory, toneDevFile, toneDevOutput } from './toneDevPaths';

it('rejects evaluation folders even if the path normalizes outside them', async () => {
  expect(() => safeToneDevPath('/results/HELDOUT/../dev/a.png')).toThrow(/outside this proof/);
  await expect(toneDevDirectory('/results/holdout-fixtures/mailboxes', 'mailboxes')).rejects.toThrow(/outside this proof/);
  await expect(toneDevOutput('/results/heldout/sheet')).rejects.toThrow(/outside this proof/);
});

it('rejects symbolic development folders and files before decoding', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tone-dev-paths-')));
  try {
    const reserved = join(root, 'holdout-fixtures');
    await mkdir(reserved);
    await symlink(reserved, join(root, 'mailboxes'));
    await expect(toneDevDirectory(join(root, 'mailboxes'), 'mailboxes')).rejects.toThrow(/outside this proof/);
    await symlink(join(reserved, 'image.png'), join(root, 'image.png'));
    expect((await lstat(join(root, 'image.png'))).isSymbolicLink()).toBe(true);
    await expect(toneDevFile(root, 'image.png')).rejects.toThrow(/regular file/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
