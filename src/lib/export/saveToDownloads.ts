import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { downloadBlob } from './exportFormats';

/** What the Mac app found: writing stopped, the file is gone, only a part is there, or it could not tell. */
export type DownloadShortfall = 'stopped' | 'missing' | 'incomplete' | 'unknown';

const WHAT_HAPPENED: Record<DownloadShortfall, (fileName: string) => string> = {
  stopped: fileName => `“${fileName}” could not be written to Downloads. Check the free space and whether the app may use that folder, then try again.`,
  missing: fileName => `“${fileName}” is not in Downloads any more. Try again.`,
  incomplete: fileName => `Only a part of “${fileName}” is in Downloads. Check the free space, then try again.`,
  unknown: fileName => `“${fileName}” could not be confirmed in Downloads. Look there before you try again.`,
};

export class DownloadNotSavedError extends Error {
  constructor(fileName: string, readonly shortfall: DownloadShortfall) {
    super(WHAT_HAPPENED[shortfall](fileName));
  }
}

/** Chromium drops every download after the tenth that a page starts within a second, and tells nobody. */
const MOST_STARTS = 9, WITHIN_MS = 1_050;
let starts: readonly number[] = [];
function takeTurn(): boolean {
  const now = Date.now();
  // A clock set back must not hold the next save for longer than that.
  starts = starts.filter(at => at <= now && now - at < WITHIN_MS);
  if (starts.length >= MOST_STARTS) return false;
  starts = [...starts, now];
  return true;
}

/**
 * Hands a file to Downloads. In the Mac app it settles once the whole file lies there, and throws
 * {@link DownloadNotSavedError} otherwise, so only code that awaited it may say "saved". A browser tells nobody what became
 * of a download: there it settles as soon as the browser was asked.
 */
export async function saveToDownloads(blob: Blob, fileName: string): Promise<void> {
  while (!takeTurn()) await new Promise((resolve) => { setTimeout(resolve, 100); });
  const url = downloadBlob(blob, fileName);
  const arrived = getPlatformHost().files?.arrived;
  if (typeof url !== 'string' || typeof arrived !== 'function') return;
  const state = await arrived({ url, bytes: blob.size }).then(answer => answer.ok ? answer.value.state : 'unknown', () => 'unknown' as const);
  if (state !== 'saved') throw new DownloadNotSavedError(fileName, state);
}
