import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchRead } from '../batchJournal';
import { openReleasePersonReader } from '../releasePersonCheck';
import type { ReviewPhoto, ReviewRun } from './runs';

const readJson = (path: string): Promise<unknown> => batchRead(path).then(bytes => JSON.parse(bytes.toString('utf8')) as unknown).catch(() => undefined);
/** The Look a run was made with: a release writes its own, and a saved-Look run keeps a copy of the file it was given. */
export async function lookOf(run: ReviewRun): Promise<unknown> {
  if (run.kind === 'release') return readJson(join(run.photos[0]?.folder ?? run.root, 'remove-logo.look.json'));
  const request = await readJson(join(run.root, 'run-v1', 'request.json')), files: unknown = isRecord(request) ? request.files : undefined;
  const look: unknown = Array.isArray(files) ? files.find(file => isRecord(file) && file.option === '--method') : undefined;
  return isRecord(look) && typeof look.copy === 'string' && /^request\/[^/]+$/u.test(look.copy) ? readJson(join(run.root, 'run-v1', look.copy)) : undefined;
}

export interface PersonFinder { (photo: ReviewPhoto): Promise<boolean>; close(): Promise<void> }

/**
 * The release's own person check, on this device, over the originals about to go into a pack. The batch checks only photos
 * it is about to release, so a stuck one with a hand in it says nothing of it. A photo the check cannot read counts as one
 * with a person. With the Look of the run, SAM 3.1 can overrule a false alarm.
 */
export function personFinder(run: ReviewRun, openReader = openReleasePersonReader): PersonFinder {
  let opened: Promise<ReturnType<typeof openReleasePersonReader>> | undefined;
  const open = async () => {
    // One reader for the photos of every folder: each would start models of its own.
    return openReader('/', await lookOf(run));
  };
  return Object.assign(async (photo: ReviewPhoto) => {
    const { verdict } = await (await (opened ??= open())).read(photo.original);
    return verdict === 'person' || verdict === 'unavailable';
  }, { close: async () => { await (await opened)?.close(); } });
}
