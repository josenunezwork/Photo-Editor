import { join } from 'node:path';
import { batchRead } from '../batchJournal';
import { openReleasePersonReader } from '../releasePersonCheck';
import type { ReviewPhoto, ReviewRun } from './runs';

export interface PersonFinder { (photo: ReviewPhoto): Promise<boolean>; close(): Promise<void> }

/**
 * The release's own person check, on this device, over the originals about to go into a pack. The batch checks only photos
 * it is about to release, so a stuck one with a hand in it says nothing of it. A photo the check cannot read counts as one
 * with a person. `look` is the saved Look of a `method run`: with it SAM 3.1 can overrule a false alarm.
 */
export function personFinder(run: ReviewRun, look?: string, openReader = openReleasePersonReader): PersonFinder {
  let opened: Promise<ReturnType<typeof openReleasePersonReader>> | undefined;
  const open = async () => {
    const method: unknown = await batchRead(look ?? join(run.photos[0]!.folder, 'remove-logo.look.json')).then(bytes => JSON.parse(bytes.toString('utf8')) as unknown, () => undefined);
    // One reader for the photos of every folder: each would start models of its own.
    return openReader('/', method);
  };
  return Object.assign(async (photo: ReviewPhoto) => {
    const { verdict } = await (await (opened ??= open())).read(photo.original);
    return verdict === 'person' || verdict === 'unavailable';
  }, { close: async () => { await (await opened)?.close(); } });
}
