import { rename } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';

import { exists, setAside, type MadeFor } from '../run/replaced';
import { verifyBatchArtifacts, type BatchArtifact, type BatchJournal, type BatchRow } from './batchJournal';
import { directory } from './storage';

/** Only these folders hold pictures for the person; previews belong to the reports. */
const holdsPictures = (path: string) => path.startsWith(join('images', sep)) || path.startsWith(join('held', sep));

/**
 * Sets aside the pictures of photos that are no longer in the photo folder (removed or renamed), which would else lie
 * among the finished ones without a word. The folder is asked, not the run: a run with --limit leaves photos out that are
 * still there. A file changed since the run made it is not ours to move and stays. Returns how many.
 */
export async function withdrawRemovedPhotos<T>(outDir: string, input: string, journal: BatchJournal<T>): Promise<number> {
  if (!await exists(input)) return 0;
  const gone: BatchRow<T>[] = [], current = new Set<string>();
  for (const row of journal.rows()) {
    if (await exists(join(input, row.key))) for (const output of row.outputs) current.add(output.path);
    else gone.push(row);
  }
  let moved = 0;
  for (const row of gone) for (const picture of row.outputs) {
    if (!holdsPictures(picture.path) || current.has(picture.path) || !await verifyBatchArtifacts(outDir, [picture])) continue;
    await setAside(outDir, picture.path, () => row.key);
    moved += 1;
  }
  return moved;
}

/**
 * Settles the pictures an earlier run in this folder made for a photo that was made again. A photo held now loses the one
 * in images/ (it moves to held/), and one that is no longer held loses its copy in held/ (it is set aside). Returns what stays in held/, for
 * the photo's journal row. Runs before that row is written: a run killed in between then makes the photo again.
 */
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
