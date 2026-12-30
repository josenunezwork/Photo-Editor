import { chmod, lstat, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRecord } from '@/lib/guards';

export type PhotoScratchKind = 'codex-app' | 'codex-cli' | 'agy-image';

export const PHOTO_SCRATCH_PREFIX = 'gimpshop-photo-scratch-';
const OWNED_FOLDER_PATTERN = /^(?:gimpshop-photo-scratch-(?:codex-app|codex-cli|agy-image)-|gimpshop-agy-image-)([1-9]\d{0,9})-[A-Za-z0-9_-]{6}$/;

let startedSweep: Promise<readonly string[]> | null = null;

export async function createPhotoScratchFolder(kind: PhotoScratchKind, parent = tmpdir()): Promise<string> {
  const root = await realpath(parent);
  const directory = await mkdtemp(join(root, `${PHOTO_SCRATCH_PREFIX}${kind}-${String(process.pid)}-`));
  await chmod(directory, 0o700);
  return directory;
}

function ownerAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Only ESRCH confirms the owner process is gone; EPERM or other errors mean a live process may still hold that PID.
    return !isRecord(error) || error.code !== 'ESRCH';
  }
}

export async function sweepPhotoScratchFolders(parent = tmpdir()): Promise<string[]> {
  const root = await realpath(parent).catch(() => parent);
  const removed: string[] = [];
  const uid = process.getuid?.();
  for (const name of await readdir(root).catch(() => [] as string[])) {
    const owner = OWNED_FOLDER_PATTERN.exec(name)?.[1];
    if (!owner) continue;
    const pid = Number(owner);
    if (!Number.isSafeInteger(pid) || pid <= 0 || ownerAlive(pid)) continue;
    const path = join(root, name);
    const folder = await lstat(path).catch(() => null);
    if (!folder?.isDirectory() || (uid !== undefined && folder.uid !== uid)) continue;
    if (await rm(path, { recursive: true, force: true }).then(() => true, () => false)) removed.push(path);
  }
  return removed;
}

export function sweepPhotoScratchFoldersAtStart(): Promise<readonly string[]> {
  startedSweep ??= sweepPhotoScratchFolders().catch(() => []);
  return startedSweep;
}
