import { chmod, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchJson, batchRead, missing } from '../batchJournal';
import { directory } from '../storage';
import type { Fault } from './faults';
import type { ReviewFile } from './runs';

/**
 * What each number of a pack really is. It stays in the run folder, and no output, pack file or manual names its place:
 * a reviewer who runs on this computer could read it, so the least is not to point there.
 */
export const REVIEW_CHECK = '.review-check';
const SCHEMA = 'review-check-v1';

export interface TruthCandidate {
  /** SHA-256 of the JPEG in the pack. */
  readonly shown: string;
  readonly files: readonly ReviewFile[];
  readonly picture: string;
  readonly fault?: Fault;
}
export interface TruthItem {
  readonly item: string;
  readonly source: string;
  readonly sourceSha256: string;
  readonly photo: string;
  /** Absent on a stuck photo. `clean`: one candidate is an untouched Ready picture. `faulty`: none is. */
  readonly check?: 'clean' | 'faulty';
  readonly candidates: readonly TruthCandidate[];
}
/** One folder the pack was written to, and the SHA-256 of each of its texts. */
export interface PackFolder { readonly path: string; readonly texts: Readonly<Record<string, string>> }
export interface PackTruth {
  readonly schema: typeof SCHEMA;
  readonly number: number;
  /** Covers the number and every picture of the pack, so an answers file cannot be used for another one. */
  readonly pack: string;
  readonly seed: string;
  /** Every folder it was written to while nobody had answered it: any of them may be the one that was looked at. */
  readonly dirs: readonly PackFolder[];
  /** A text in one of its folders was changed. Nobody can tell any more which folder was looked at, so it takes no answers. */
  readonly changed?: true;
  readonly items: readonly TruthItem[];
}

export async function readTruths(root: string): Promise<readonly PackTruth[]> {
  const folder = join(root, REVIEW_CHECK);
  const names = await readdir(folder).catch(error => { if (missing(error)) return []; throw error; });
  const truths: PackTruth[] = [];
  for (const name of names.filter(name => /^pack-\d+\.json$/u.test(name))) {
    const value: unknown = JSON.parse((await batchRead(join(folder, name), 64 * 1024 ** 2)).toString('utf8'));
    if (!isRecord(value) || value.schema !== SCHEMA || !Array.isArray(value.items)) throw new Error('A record of an earlier review pack cannot be read. Nothing was changed.');
    truths.push(value as unknown as PackTruth);
  }
  return truths.sort((a, b) => a.number - b.number);
}

export async function saveTruth(root: string, truth: Omit<PackTruth, 'schema'>): Promise<void> {
  const folder = join(root, REVIEW_CHECK), name = `${REVIEW_CHECK}/pack-${truth.number}.json`;
  await directory(folder);
  await chmod(folder, 0o700);
  await batchJson(root, name, { schema: SCHEMA, ...truth });
  await chmod(join(root, name), 0o600);
}
