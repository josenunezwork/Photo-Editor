import { rename } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';

import { setAside } from '../run/replaced';
import { batchArtifact, verifyBatchArtifacts, type BatchArtifact } from './batchJournal';
import { directory } from './storage';

/**
 * Settles the pictures an earlier run in this folder made for a photo that was made again. A photo held now loses the one
 * in images/ (it moves to held/), and one that is no longer held loses its copy in held/ (it is set aside). Returns what stays in held/, for
 * the photo's journal row. Runs before that row is written: a run killed in between then makes the photo again.
 */
export async function withdrawPictures(outDir: string, photo: string, earlier: readonly BatchArtifact[], current: readonly string[], held: boolean): Promise<BatchArtifact[]> {
  const stays: BatchArtifact[] = [];
  for (const picture of earlier) {
    const delivered = picture.path.startsWith(join('images', sep));
    if (!delivered && !picture.path.startsWith(join('held', sep))) continue;
    if (current.includes(picture.path) || delivered && !held || !await verifyBatchArtifacts(outDir, [picture])) continue;
    const kept = delivered ? join('held', picture.path.slice(join('images', sep).length)) : picture.path;
    if (!held || current.includes(kept)) { await setAside(outDir, picture.path, photo); continue; }
    if (delivered) {
      await directory(join(outDir, 'held')); await directory(dirname(join(outDir, kept)));
      if (await batchArtifact(outDir, kept).catch(() => null)) await setAside(outDir, kept, photo);
      await rename(join(outDir, picture.path), join(outDir, kept));
    }
    stays.push({ path: kept, sha256: picture.sha256 });
  }
  return stays;
}
