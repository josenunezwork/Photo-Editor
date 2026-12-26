import { useCallback, useState } from 'react';

import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { CombineGroupPhotosDialog } from './lazyMenuBarDialogs';

/** Lazy host for Edit ▸ Combine Group Photos…, loaded only on first use. */
export function useCombineGroupPhotosDialog() {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const openCombineGroupPhotos = useCallback(() => setDialog({ mounted: true, open: true }), []);
  const combineGroupPhotosDialog = dialog.mounted ? (
    <SeparateSuspense>
      <CombineGroupPhotosDialog
        onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))}
        open={dialog.open}
      />
    </SeparateSuspense>
  ) : null;
  return { openCombineGroupPhotos, combineGroupPhotosDialog };
}
