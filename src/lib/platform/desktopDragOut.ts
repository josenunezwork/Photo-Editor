// Dragging a finished result out of the desktop app to Finder. The caller has the person's own export
// bytes (a File it already encoded); the shell writes them to a private temporary folder and starts
// the native drag. Nothing here reads a path or a setting, and nothing leaves the device. On the web
// `host.files` is null, so the helpers answer "not available" and the page's own behaviour is unchanged.

import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

export function canDragOut(host: PlatformHost = getPlatformHost()): boolean {
  return host.files !== null;
}

/** Hands one file to the shell's native drag. Resolves true when the shell started it. Never throws. */
export async function dragResultOut(file: Blob, name: string, host: PlatformHost = getPlatformHost()): Promise<boolean> {
  const files = host.files;
  if (files === null) return false;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0) return false;
    return (await files.dragOut({ name, bytes })).ok;
  } catch {
    return false;
  }
}

/** Props for an element that stands for one result file: draggable on the desktop, nothing on the web. */
export function resultDragProps(file: Blob, name: string, host: PlatformHost = getPlatformHost()): {
  draggable?: true;
  onDragStart?: (event: { preventDefault: () => void }) => void;
} {
  if (!canDragOut(host)) return {};
  return { draggable: true, onDragStart: (event) => { event.preventDefault(); void dragResultOut(file, name, host); } };
}
