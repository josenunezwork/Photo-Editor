import { devPhotosPath } from '@/test/devPhotos';
import { readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { assertDevForgePhotoPath } from './forge';

export const DEFAULT_DEV_SMB_ROOT = devPhotosPath('smb');

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_SMB_SUBDIRS = ['lockers', 'lockers-1000', 'mailboxes'] as const;

export interface DevPhotoInventory {
  readonly lockers: readonly string[];
  readonly lockers1000: readonly string[];
  readonly mailboxes: readonly string[];
  readonly periodic: readonly string[];
  readonly cleanCorner: readonly string[];
  readonly all: readonly string[];
}

function isPeriodicFilename(name: string): boolean {
  return /vented|louver|perforat|ribbed|horizontal-mailbox|vertical-style|rack-ladder|4c-/i.test(name);
}

export async function listDevSmbPhotos(smbRoot = DEFAULT_DEV_SMB_ROOT): Promise<DevPhotoInventory> {
  assertDevForgePhotoPath(smbRoot);
  const root = resolve(smbRoot);
  const byDir: Record<typeof ALLOWED_SMB_SUBDIRS[number], string[]> = {
    lockers: [],
    'lockers-1000': [],
    mailboxes: [],
  };
  for (const sub of ALLOWED_SMB_SUBDIRS) {
    const dir = join(root, sub);
    assertDevForgePhotoPath(dir);
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      const full = join(dir, entry.name);
      assertDevForgePhotoPath(full);
      byDir[sub].push(full);
    }
    byDir[sub].sort();
  }
  const all = [...byDir.lockers, ...byDir['lockers-1000'], ...byDir.mailboxes];
  const periodic = all.filter(p => isPeriodicFilename(p));
  const cleanCorner = [...byDir['lockers-1000'], ...byDir.lockers.filter(p => !/55-|57-|65-/.test(p))];
  return {
    lockers: byDir.lockers,
    lockers1000: byDir['lockers-1000'],
    mailboxes: byDir.mailboxes,
    periodic: periodic.length ? periodic : all,
    cleanCorner: cleanCorner.length ? cleanCorner : all,
    all,
  };
}
