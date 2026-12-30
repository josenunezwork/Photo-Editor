import { readdir, rename } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';

import { exists, setAside, type MadeFor } from '../run/replaced';
import { missing, verifyBatchArtifacts, type BatchArtifact, type BatchJournal, type BatchRow } from './batchJournal';
import { nameOnDisk } from './nameOnDisk';
import { directory } from './storage';

const holdsPictures = (path: string) => path.startsWith(join('images', sep)) || path.startsWith(join('held', sep));

const names = (folder: string) => readdir(folder).catch((error: unknown) => {
  if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error;
  return null;
});

export async function withdrawRemovedPhotos<T>(outDir: string, input: string, journal: BatchJournal<T>): Promise<number> {
  const photos = await names(input);
  if (!photos) return 0;
  const listed = new Map([[input, new Set(photos)]]);
  // Listed, because the disk also finds "Mug.png" when the photo is now called "mug.png".
  const isThere = async (key: string) => {
    let folder = input;
    for (const name of key.split(sep)) {
      if (!listed.has(folder)) listed.set(folder, new Set(await names(folder)));
      if (!listed.get(folder)!.has(name)) return false;
      folder = join(folder, name);
    }
    return true;
  };
  const gone: BatchRow<T>[] = [], current = new Set<string>();
  for (const row of journal.rows()) {
    if (await isThere(row.key)) for (const output of row.outputs) current.add(nameOnDisk(output.path));
    else gone.push(row);
  }
  let moved = 0;
  for (const row of gone) for (const picture of row.outputs) {
    if (!holdsPictures(picture.path) || current.has(nameOnDisk(picture.path)) || !await verifyBatchArtifacts(outDir, [picture])) continue;
    await setAside(outDir, picture.path, () => row.key);
    moved += 1;
  }
  return moved;
}

export async function withdrawPictures(outDir: string, madeFor: MadeFor, earlier: readonly BatchArtifact[], current: readonly string[], held: boolean): Promise<BatchArtifact[]> {
  const stays: BatchArtifact[] = [];
  for (const picture of earlier) {
    const delivered = picture.path.startsWith(join('images', sep));
    if (!holdsPictures(picture.path)) continue;
    if (current.includes(picture.path) || delivered && !held || !await verifyBatchArtifacts(outDir, [picture])) continue;
    const kept = delivered ? join('held', picture.path.slice(join('images', sep).length)) : picture.path;
    if (!held || current.includes(kept)) { await setAside(outDir, picture.path, madeFor); continue; }
    if (delivered) {
      await directory(join(outDir, 'held')); await directory(dirname(join(outDir, kept)));
      if (await exists(join(outDir, kept))) await setAside(outDir, kept, madeFor);
      await rename(join(outDir, picture.path), join(outDir, kept));
    }
    stays.push({ path: kept, sha256: picture.sha256 });
  }
  return stays;
}
