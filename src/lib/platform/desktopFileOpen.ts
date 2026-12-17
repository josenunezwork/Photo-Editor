// Pictures the person opens with the desktop app from Finder ("Open With", a double click, `open -a`).
// The shell queues them and says so with `files.opened`; this takes them and hands them to the editor
// the way a drop does: one synthetic `drop` on the window, which the editor's existing window drop
// handler turns into the same open it runs for a dragged file. The editor consumes the drop by calling
// `preventDefault`; until it has (the editor may still be loading), the drop is sent again, a few
// times, then given up. The renderer never sees a path: only names and bytes arrive.
// On the web `host.files` is null and nothing happens.

import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = Object.freeze({
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff',
  heic: 'image/heic', heif: 'image/heif', psd: 'image/vnd.adobe.photoshop',
});

export const OPEN_RETRY_MS = 500;
export const OPEN_MAX_ATTEMPTS = 40;

export function mimeForName(name: string): string {
  const dot = name.lastIndexOf('.');
  return (dot >= 0 ? MIME_BY_EXTENSION[name.slice(dot + 1).toLowerCase()] : undefined) ?? '';
}

/** Sends one drop of `files` to the window; true when something consumed it (called `preventDefault`). */
export function dispatchFileDrop(files: readonly File[], target: EventTarget = window): boolean {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  const event = new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

export interface FileOpenDeps {
  readonly host: PlatformHost;
  /** Sends a drop; true when the editor took it. */
  readonly drop: (files: readonly File[]) => boolean;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
}

/**
 * Starts listening. Takes whatever the shell already queued, then every later `files.opened`. Returns
 * a stop function. Never throws.
 */
export function startDesktopFileOpen(deps: Partial<FileOpenDeps> = {}): () => void {
  const host = deps.host ?? getPlatformHost();
  const files = host.files;
  if (files === null) return () => undefined;
  const drop = deps.drop ?? ((list: readonly File[]) => dispatchFileDrop(list));
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  let stopped = false;
  let taking = false;
  let again = false;

  const deliver = (list: readonly File[], attempt: number): void => {
    if (stopped || list.length === 0) return;
    let taken = false;
    try { taken = drop(list); } catch { taken = false; }
    if (!taken && attempt + 1 < OPEN_MAX_ATTEMPTS) setTimer(() => { deliver(list, attempt + 1); }, OPEN_RETRY_MS);
  };

  const take = async (): Promise<void> => {
    if (taking) { again = true; return; }
    taking = true;
    try {
      do {
        again = false;
        const reply = await files.takeOpened({});
        if (reply.ok && reply.value.files.length > 0) {
          deliver(reply.value.files.map(file => new File([file.bytes as BlobPart], file.name, { type: mimeForName(file.name) })), 0);
        }
      } while (again && !stopped);
    } catch {
      // A failed take leaves the files queued in the shell for the next event.
    } finally {
      taking = false;
    }
  };

  const unsubscribe = files.onOpened(() => { void take(); });
  void take();
  return () => { stopped = true; unsubscribe(); };
}
