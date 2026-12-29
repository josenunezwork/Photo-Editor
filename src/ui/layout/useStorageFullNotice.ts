import { useEffect, useState } from 'react';
import type { StorageFullNotice } from '@/lib/platform/localStorageCopy';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** Shows that a look, a preset or a choice could not be put on the disk. `localStorageCopy.ts`, which loads later, writes all of it. */
export function useStorageFullNotice(): void {
  const actions = useOptionalCanvasActions();
  const [notice, setNotice] = useState<StorageFullNotice>();
  useEffect(() => {
    const tell = (event: Event) => setNotice((event as CustomEvent<StorageFullNotice>).detail);
    addEventListener('gimpshop:settings-not-stored', tell);
    return () => removeEventListener('gimpshop:settings-not-stored', tell);
  }, []);
  // Told while the editor is still loading, it waits for the notices to be there.
  useEffect(() => { if (notice) actions?.showToast(...notice); }, [actions, notice]);
}
