import { useCallback, useEffect, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { retryableSurface, SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { subscribeBeforeAfterOpen } from './beforeAfterDialogState';
import { MovingPictureDialog } from './lazyMenuBarDialogs';

const BeforeAfterDialog = retryableSurface(
  async () => ({ default: (await import('@/ui/dialogs/BeforeAfterDialog')).BeforeAfterDialog }),
  'Export Before and After',
  'dialog',
  { widthClass: 'w-[min(880px,calc(100vw-24px))]', rows: 8 },
);

/** Lazy mount host for File ▸ Export Moving Picture… and File ▸ Export Before and After… so their dialogs and shared encoder load only when opened. */
export function useMovingPictureDialog(applyTypedWords: () => boolean) {
  const [movingDialog, setMovingDialog] = useState({ mounted: false, open: false });
  const [beforeAfterDialog, setBeforeAfterDialog] = useState({ mounted: false, open: false });

  const openMovingPictureDialog = useCallback(() => {
    if (!applyTypedWords()) return;
    if (!useEditorStore.getState().document) return;
    setMovingDialog({ mounted: true, open: true });
  }, [applyTypedWords]);

  useEffect(() => subscribeBeforeAfterOpen(() => {
    if (!applyTypedWords()) return;
    if (!useEditorStore.getState().document) return;
    setBeforeAfterDialog({ mounted: true, open: true });
  }), [applyTypedWords]);

  const movingPictureDialog = movingDialog.mounted || beforeAfterDialog.mounted ? (
    <>
      {movingDialog.mounted ? (
        <SeparateSuspense>
          <MovingPictureDialog
            onOpenChange={(open) => setMovingDialog((shown) => ({ ...shown, open }))}
            open={movingDialog.open}
          />
        </SeparateSuspense>
      ) : null}
      {beforeAfterDialog.mounted ? (
        <SeparateSuspense>
          <BeforeAfterDialog
            onOpenChange={(open) => setBeforeAfterDialog((shown) => ({ ...shown, open }))}
            open={beforeAfterDialog.open}
          />
        </SeparateSuspense>
      ) : null}
    </>
  ) : null;
  return { openMovingPictureDialog, movingPictureDialog };
}
