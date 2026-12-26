import { useCallback, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { MovingPictureDialog } from './lazyMenuBarDialogs';

/** Lazy mount host for File ▸ Export Moving Picture… so its encoder and dialog load only when opened. */
export function useMovingPictureDialog(applyTypedWords: () => boolean) {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const openMovingPictureDialog = useCallback(() => {
    if (!applyTypedWords()) return;
    if (!useEditorStore.getState().document) return;
    setDialog({ mounted: true, open: true });
  }, [applyTypedWords]);
  const movingPictureDialog = dialog.mounted ? (
    <SeparateSuspense>
      <MovingPictureDialog onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))} open={dialog.open} />
    </SeparateSuspense>
  ) : null;
  return { openMovingPictureDialog, movingPictureDialog };
}
