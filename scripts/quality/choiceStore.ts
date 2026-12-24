import { constants } from 'node:fs';
import { mkdir, open, realpath, rename, stat } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { PAID_CUTOUT, qualityStanding, YES_COVERS, type QualityChoice, type QualityPlace, type QualityStanding, type QualityUse } from '@/lib/run/quality/choice';
import { qualityWordsDigest } from '@/lib/run/quality/words';
import { machineSpendDirectory } from '../spendTotal/read';

/**
 * One small private file per project or folder, beside the spending records. It is never written into a photo folder, a
 * project, a backup or a Look, so nothing that is copied or restored carries a yes. A damaged file speaks for its own
 * place only, and answering again replaces it.
 */
export function qualityChoiceDirectory(environment: NodeJS.ProcessEnv = process.env): string | null {
  // Null under the test runner: a test must never read or replace a person's answer.
  return environment.VITEST ? null : join(machineSpendDirectory(), 'quality-choices');
}

/** The disk itself is not part of it: a whole external disk copied block by block and mounted under the same name would pass. */
export async function folderPlace(folder: string): Promise<QualityPlace> {
  const path = await realpath(folder), info = await stat(path, { bigint: true });
  if (!info.isDirectory()) throw new Error('Not a folder: ' + folder);
  return { kind: 'folder', path, inode: String(info.ino), created: String(info.birthtimeNs) };
}

const fileOf = (directory: string, place: QualityPlace) =>
  join(directory, createHash('sha256').update(place.kind + '\n' + (place.kind === 'folder' ? place.path : place.id)).digest('hex') + '.json');

async function readSaved(directory: string, place: QualityPlace): Promise<unknown> {
  try {
    const file = await open(fileOf(directory, place), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if ((await file.stat()).size > 16_384) return 'too large';
      return JSON.parse(await file.readFile('utf8')) ?? 'empty';
    } finally { await file.close(); }
  } catch (error) { return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? null : 'unreadable'; }
}

/** What the saved answer for this place means at this moment. */
export async function readQualityStanding(directory: string | null, place: QualityPlace, use: QualityUse): Promise<QualityStanding> {
  if (directory === null) return { standing: 'none' };
  return qualityStanding(await readSaved(directory, place), { place, use, words: await qualityWordsDigest(place.kind) });
}

/** Replaces the answer in one step. Call it only with an answer a person gave to the words of `qualityWords`, which name what a yes covers. */
export async function saveQualityChoice(directory: string, place: QualityPlace, answer: Readonly<{ quality: QualityChoice['quality']; limitMicros: number }>): Promise<void> {
  const choice: QualityChoice = { v: 1, at: new Date().toISOString(), place, quality: answer.quality, service: PAID_CUTOUT.service, sends: YES_COVERS[place.kind],
    limitMicros: answer.limitMicros, words: await qualityWordsDigest(place.kind) };
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = fileOf(directory, place), pending = `${path}.${randomUUID()}`;
  const file = await open(pending, 'wx', 0o600);
  try { await file.writeFile(JSON.stringify(choice, null, 2) + '\n'); await file.sync(); } finally { await file.close(); }
  await rename(pending, path);
}
