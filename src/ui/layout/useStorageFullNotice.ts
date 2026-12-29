import { useEffect } from 'react';
import type { StorageFullNotice } from '@/lib/platform/localStorageCopy';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** Shows that a look, a preset or a choice could not be put on the disk. `localStorageCopy.ts`, which loads later, writes all of it. */
export function useStorageFullNotice(): void {
  const actions = useOptionalCanvasActions();
  useEffect(() => {
    // Not prevented means nobody showed it yet: the sender asks again.
    const tell = (event: Event) => { if (actions) { event.preventDefault(); actions.showToast(...(event as CustomEvent<StorageFullNotice>).detail); } };
    addEventListener('gimpshop:settings-not-stored', tell);
    return () => removeEventListener('gimpshop:settings-not-stored', tell);
  }, [actions]);
}
