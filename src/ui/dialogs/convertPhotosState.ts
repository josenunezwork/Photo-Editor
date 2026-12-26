import { useSyncExternalStore } from 'react';

import { getHandleFromDataTransferItem } from '@/lib/platform/fsAccess';

export const CONVERT_PHOTOS_COMMAND = 'Convert Photos…';

/** Files let go over a window, and with them a handle for each, since a folder comes without its files. */
export interface DroppedPhotos {
  readonly files: readonly File[];
  readonly handles: Promise<readonly (FileSystemFileHandle | FileSystemDirectoryHandle | null)[]>;
}

/** To be called while the drop is being handled: the browser empties it right after. */
export function readDroppedPhotos(transfer: DataTransfer): DroppedPhotos {
  const items = Array.from(transfer.items).filter((item) => item.kind === 'file');
  return { files: Array.from(transfer.files), handles: Promise.all(items.map(getHandleFromDataTransferItem)) };
}

/** Convert Photos opens from the File menu, from Start and by a drop on Start. Null while it is closed. */
let open: { readonly dropped?: DroppedPhotos } | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

function publish(next: typeof open): void {
  open = next;
  for (const listener of [...listeners]) listener();
}

export const openConvertPhotos = (dropped?: DroppedPhotos): void => publish({ dropped });
export const closeConvertPhotos = (): void => publish(null);
export const useConvertPhotos = (): typeof open => useSyncExternalStore(subscribe, () => open);
