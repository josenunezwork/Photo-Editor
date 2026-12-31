import { useEffect, useState } from 'react';

import { browserStoragePersisted, estimateBrowserStorage, type BrowserStorageEstimate } from '@/lib/library/storageUsage';

/** How full the browser's storage is and whether it is kept, read again when the project or its stored pictures change. */
export function useProjectBrowserStorage(projectId: string, snapshotTileSignature: string): {
  readonly storage: BrowserStorageEstimate | null;
  readonly storagePersisted: boolean | null;
} {
  const [storage, setStorage] = useState<BrowserStorageEstimate | null>(null);
  const [storagePersisted, setStoragePersisted] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void estimateBrowserStorage().then((estimate) => {
      if (!cancelled) setStorage(estimate);
    });
    void browserStoragePersisted().then((persisted) => {
      if (!cancelled) setStoragePersisted(persisted);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, snapshotTileSignature]);
  return { storage, storagePersisted };
}
