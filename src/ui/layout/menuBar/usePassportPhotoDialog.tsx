import { useCallback, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { PassportPhotoDialog } from './lazyMenuBarDialogs';

/** Lazy mount host for File ▸ Passport or ID Photo… so its rules, checks and dialog load only when opened. */
export function usePassportPhotoDialog(applyTypedWords: () => boolean) {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const openPassportPhotoDialog = useCallback(() => {
    if (!applyTypedWords()) return;
    if (!useEditorStore.getState().document) return;
    setDialog({ mounted: true, open: true });
  }, [applyTypedWords]);
  const passportPhotoDialog = dialog.mounted ? (
    <SeparateSuspense>
      <PassportPhotoDialog onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))} open={dialog.open} />
    </SeparateSuspense>
  ) : null;
  return { openPassportPhotoDialog, passportPhotoDialog };
}
