import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import proof from './catalogue/proof/sharedOverlayResults.json';
import { readSmbLockerPhotoNames, smbMailboxPhotoNames } from '../tests/runner/smb-development-photo-files';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, readdir: vi.fn(fs.readdir), readFile: vi.fn(fs.readFile) };
});

let root: string;
const names = Array.from({ length: 99 }, (_, index) => `locker-${String(index + 1).padStart(2, '0')}.jpg`);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'smb-development-files-'));
  vi.stubEnv('GIMPSHOP_SMB_LOCKER_TASK_FILE', undefined);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it('uses the 43 named mailbox rows from the tracked development receipt', () => {
  const mailboxes = proof.groups.find(group => group.folder === 'mailboxes')!;
  expect(smbMailboxPhotoNames).toHaveLength(43);
  expect(smbMailboxPhotoNames).toEqual(mailboxes.rows.map(row => row.path).sort());
});

it('reads the exact locker task file and never visits synthetic photo directories', async () => {
  await mkdir(join(root, 'lockers', 'heldout'), { recursive: true });
  await writeFile(join(root, 'lockers', 'unlisted.jpg'), '');
  await writeFile(join(root, 'lockers-task-files.json'), JSON.stringify([...names].reverse()));

  vi.mocked(readdir).mockClear();
  vi.mocked(readFile).mockClear();
  expect(await readSmbLockerPhotoNames(root)).toEqual(names);
  expect(vi.mocked(readdir)).not.toHaveBeenCalled();
  expect(vi.mocked(readFile).mock.calls).toEqual([[await realpath(join(root, 'lockers-task-files.json')), 'utf8']]);
});

it('requires the full task list when locker photos are available', async () => {
  await mkdir(join(root, 'lockers'));
  await expect(readSmbLockerPhotoNames(root)).rejects.toThrow(/Supply the 99 original locker filenames/u);
  await writeFile(join(root, 'lockers-task-files.json'), JSON.stringify(names.slice(1)));
  await expect(readSmbLockerPhotoNames(root)).rejects.toThrow(/99 unique development image basenames/u);
});

it.each(['../other.jpg', 'holdout.jpg', 'locker-02.jpg'])('rejects unsafe or duplicate task names such as %s', async (entry) => {
  await writeFile(join(root, 'lockers-task-files.json'), JSON.stringify([entry, ...names.slice(1)]));
  await expect(readSmbLockerPhotoNames(root)).rejects.toThrow(/99 unique development image basenames/u);
});

it('refuses a held-out task file path before reading it', async () => {
  vi.stubEnv('GIMPSHOP_SMB_LOCKER_TASK_FILE', join(root, 'heldout', 'tasks.json'));
  vi.mocked(readFile).mockClear();
  await expect(readSmbLockerPhotoNames(root)).rejects.toThrow(/must be development paths/u);
  expect(vi.mocked(readFile)).not.toHaveBeenCalled();
  await mkdir(join(root, 'heldout'));
  const heldOutFile = join(root, 'heldout', 'tasks.json');
  await writeFile(heldOutFile, JSON.stringify(names));
  await symlink(heldOutFile, join(root, 'lockers-task-files.json'));
  vi.stubEnv('GIMPSHOP_SMB_LOCKER_TASK_FILE', undefined);
  await expect(readSmbLockerPhotoNames(root)).rejects.toThrow(/must be development paths/u);
  expect(vi.mocked(readFile)).not.toHaveBeenCalled();
});
