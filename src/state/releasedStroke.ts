import { flushPendingRasterCommit, hasPendingRasterCommit } from './editorStore';

const LONGEST_WAIT_MS = 20_000;
const POLL_MS = 30;

/**
 * Resolves once a stroke that was let go is finished. Until then its layer may hold half of it and the document none. A
 * heal goes on for seconds on a large photo, and its last pass is the one that makes it good: `flushPendingRasterCommit`
 * skips that pass for good. So whoever is asked to keep, send or leave the photo waits here first and reads the document after.
 * `sayWhy` runs when the wait is long enough to be noticed.
 */
export async function releasedStrokeFinished(sayWhy?: () => void): Promise<void> {
  if (!hasPendingRasterCommit()) return;
  const deadline = Date.now() + LONGEST_WAIT_MS;
  const telling = sayWhy && setTimeout(sayWhy, 300);
  while (hasPendingRasterCommit()) {
    if (Date.now() >= deadline) { flushPendingRasterCommit(); break; }
    await new Promise<void>((resolve) => { setTimeout(resolve, POLL_MS); });
  }
  clearTimeout(telling);
}

/** Opens a window on the finished photo: at once when no stroke is pending. */
export function afterReleasedStroke(open: () => void, windowName: string, say?: (message: string, tone: 'info') => void): void {
  if (!hasPendingRasterCommit()) { open(); return; }
  void releasedStrokeFinished(() => say?.(`Finishing your last stroke. ${windowName} opens right after.`, 'info')).then(open);
}
