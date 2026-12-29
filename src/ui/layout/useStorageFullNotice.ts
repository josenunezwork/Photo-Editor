import { useEffect } from 'react';
import type { ShowNotification } from '@/lib/platform/notifications';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** Shows that a choice could not be stored. `storedList.ts`, which writes all of them, sends it. */
export function useStorageFullNotice(): void {
  const actions = useOptionalCanvasActions();
  useEffect(() => {
    // Not prevented means nobody showed it yet: the sender asks again.
    const tell = (event: Event) => { if (actions) { event.preventDefault(); actions.showToast(...(event as CustomEvent<Parameters<ShowNotification>>).detail); } };
    addEventListener('gimpshop:settings-not-stored', tell);
    return () => removeEventListener('gimpshop:settings-not-stored', tell);
  }, [actions]);
}
