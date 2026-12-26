import { useCallback, useState } from 'react';

import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { PhotoMosaicDialog } from './lazyMenuBarDialogs';

/** Lazy host for File ▸ New Photo Mosaic…, loaded the first time it is chosen. */
export function usePhotoMosaicDialog() {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const openPhotoMosaic = useCallback(() => setDialog({ mounted: true, open: true }), []);
  const photoMosaicDialog = dialog.mounted ? (
    <SeparateSuspense>
      <PhotoMosaicDialog onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))} open={dialog.open} />
    </SeparateSuspense>
  ) : null;
  return { openPhotoMosaic, photoMosaicDialog };
}
