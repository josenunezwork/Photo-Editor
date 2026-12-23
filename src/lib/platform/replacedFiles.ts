import { PROCESS_RESOURCE_NAMES, scopedResourceName } from './resourceScope';

/**
 * Tells this browser's other windows that a file was emptied or written here, so a document they opened from it
 * stops counting as saved. A handle can be compared with `isSameEntry` in every window of the same site; it never
 * leaves the device. Best effort: without BroadcastChannel each window knows only its own saves.
 */
let channel: BroadcastChannel | null = null;

function openChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel !== 'function') return null;
  try { return new BroadcastChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.replacedFiles)); } catch { return null; }
}

function isFileHandle(value: unknown): value is FileSystemFileHandle {
  return typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'file'
    && typeof (value as { name?: unknown }).name === 'string'
    // Without this a comparison would throw, and a failed comparison counts as the same file for every document.
    && typeof (value as { isSameEntry?: unknown }).isSameEntry === 'function';
}

/** One listener per page. The page's own announcements never come back to it. */
export function onFileReplacedElsewhere(listener: (handle: FileSystemFileHandle) => void): () => void {
  const opened = openChannel();
  if (!opened) return () => {};
  channel = opened;
  opened.onmessage = (event: MessageEvent<unknown>) => { if (isFileHandle(event.data)) listener(event.data); };
  return () => {
    if (channel === opened) channel = null;
    opened.close();
  };
}

export function announceReplacedFile(handle: FileSystemFileHandle): void {
  // A missed notice must never turn a save that landed into a failure.
  try { channel?.postMessage(handle); } catch { /* This handle cannot be sent. */ }
}
