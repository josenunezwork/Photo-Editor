import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PHOTO_SCRATCH_PREFIX, createPhotoScratchFolder, sweepPhotoScratchFolders } from './photoScratchFolder';

const roots: string[] = [];
async function temporary(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'photo-scratch-test-')));
  roots.push(root);
  return root;
}
const gone = (path: string) => access(path).then(() => false, () => true);

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('photo scratch folders', () => {
  it('creates 0o700 owner-tagged folders for every photo worker kind', async () => {
    const parent = await temporary();
    for (const kind of ['codex-app', 'codex-cli', 'agy-image'] as const) {
      const folder = await createPhotoScratchFolder(kind, parent);
      expect(basename(folder)).toMatch(new RegExp(`^${PHOTO_SCRATCH_PREFIX}${kind}-${String(process.pid)}-[A-Za-z0-9_-]{6}$`));
      expect((await stat(folder)).mode & 0o777).toBe(0o700);
    }
  });

  it('sweeps only dead-owner photo folders, never live old ones, symlinks or other programs', async () => {
    const parent = await temporary();
    const dead = spawn('/usr/bin/true');
    await new Promise(resolve => { dead.once('exit', resolve); });
    const deadPid = String(dead.pid), livePid = String(process.pid);

    const deadCodexApp = join(parent, `${PHOTO_SCRATCH_PREFIX}codex-app-${deadPid}-abc123`);
    const deadCodexCli = join(parent, `${PHOTO_SCRATCH_PREFIX}codex-cli-${deadPid}-def456`);
    const deadAgy = join(parent, `${PHOTO_SCRATCH_PREFIX}agy-image-${deadPid}-ghi789`);
    const deadLegacy = join(parent, `gimpshop-agy-image-${deadPid}-jkl012`);
    const liveOld = await createPhotoScratchFolder('codex-app', parent);
    const liveFresh = await createPhotoScratchFolder('codex-cli', parent);
    const otherProgram = join(parent, 'other-app-123-abc123');
    const untagged = join(parent, 'gia-codex-abc123');
    const badPid = join(parent, `${PHOTO_SCRATCH_PREFIX}codex-cli-0-abc123`);

    for (const folder of [deadCodexApp, deadCodexCli, deadAgy, deadLegacy, otherProgram, untagged, badPid]) {
      await mkdir(folder, { mode: 0o700 });
      await writeFile(join(folder, 'image-01.png'), 'photo');
    }
    await writeFile(join(liveOld, 'image-01.png'), 'live-old-photo');
    await writeFile(join(liveFresh, 'image-01.png'), 'live-fresh-photo');
    await utimes(liveOld, 1, 1);
    const link = join(parent, `${PHOTO_SCRATCH_PREFIX}codex-app-${deadPid}-lnk999`);
    await symlink(otherProgram, link);

    const removed = await sweepPhotoScratchFolders(parent);
    expect(new Set(removed)).toEqual(new Set([deadCodexApp, deadCodexCli, deadAgy, deadLegacy]));
    expect(await Promise.all([deadCodexApp, deadCodexCli, deadAgy, deadLegacy].map(gone))).toEqual([true, true, true, true]);
    expect(await Promise.all([liveOld, liveFresh, otherProgram, untagged, badPid].map(gone))).toEqual([false, false, false, false, false]);
    expect(await gone(join(otherProgram, 'image-01.png'))).toBe(false);
    expect(await gone(join(liveOld, 'image-01.png'))).toBe(false);
    // Double-check live PID did not get confused by a dead PID reuse check
    expect(basename(liveFresh)).toContain(`-${livePid}-`);
  });
});
