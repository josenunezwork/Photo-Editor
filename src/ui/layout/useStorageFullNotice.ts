import { useEffect } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** Shows that a look, a preset or a choice could not be put on the disk (`localStorageCopy.ts` writes the sentence). */
export function useStorageFullNotice(actions: { readonly current: CanvasActions | null }): void {
  useEffect(() => {
    const tell = (event: Event) => actions.current?.showToast((event as CustomEvent<string>).detail, 'error', undefined, undefined,
      { subject: { kind: 'application', key: 'storage-full' }, ending: { kind: 'dismissed' }, replaceKey: 'storage-full' });
    window.addEventListener('gimpshop:settings-not-stored', tell);
    return () => window.removeEventListener('gimpshop:settings-not-stored', tell);
  }, [actions]);
}
