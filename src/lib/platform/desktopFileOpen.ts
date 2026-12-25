// Pictures and projects the person opens with the desktop app from the system ("Open With", a double click, the Dock).
// The shell queues them and says so with `files.opened`; this takes them and hands them to the editor. The renderer
// never sees a path: only names and bytes arrive.

import type { PlatformFilesSection } from '@/lib/platform/host/platformHost';

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = Object.freeze({
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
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

/** Takes whatever the shell already queued, then every later `files.opened`. Returns a stop function. Never throws. */
export function startDesktopFileOpen(files: Pick<PlatformFilesSection, 'takeOpened' | 'onOpened'>, open: (list: readonly File[]) => void): () => void {
  let stopped = false;
  let taking = false;
  let again = false;

  const take = async (): Promise<void> => {
    again = true;
    if (taking) return;
    taking = true;
    try {
      // One reply is capped, so a large opening comes in several.
      while (again && !stopped) {
        again = false;
        const reply = await files.takeOpened({});
        if (!reply.ok || reply.value.files.length === 0) continue;
        again = true;
        open(reply.value.files.map(file => new File([file.bytes as BlobPart], file.name, { type: mimeForName(file.name) })));
      }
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
