import { useEffect, useState } from 'react';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** Shows that a look, a preset or a choice could not be put on the disk (`localStorageCopy.ts` writes the sentence). */
export function useStorageFullNotice(): void {
  const actions = useOptionalCanvasActions();
  const [notice, setNotice] = useState<{ readonly sentence: string } | null>(null);
  useEffect(() => {
    const tell = (event: Event) => setNotice({ sentence: (event as CustomEvent<string>).detail });
    window.addEventListener('gimpshop:settings-not-stored', tell);
    return () => window.removeEventListener('gimpshop:settings-not-stored', tell);
  }, []);
  // Told while the editor is still loading, it waits for the notices to be there.
  useEffect(() => {
    if (!notice || !actions) return;
    actions.showToast(notice.sentence, 'error', undefined, undefined, { subject: { kind: 'application', key: 'storage-full' }, ending: { kind: 'dismissed' }, replaceKey: 'storage-full' });
    setNotice(null);
  }, [actions, notice]);
}
