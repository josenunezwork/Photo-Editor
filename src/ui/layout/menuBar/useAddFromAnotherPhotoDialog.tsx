import { useCallback, useState } from 'react';

import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { AddFromPhotoDialog } from './lazyMenuBarDialogs';

/** The dialog behind Layer ▸ Add from Another Photo…, loaded only when chosen. */
export function useAddFromAnotherPhotoDialog() {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const openAddFromAnotherPhoto = useCallback(() => setDialog({ mounted: true, open: true }), []);
  const addFromAnotherPhotoDialog = dialog.mounted ? (
    <SeparateSuspense>
      <AddFromPhotoDialog
        onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))}
        open={dialog.open}
      />
    </SeparateSuspense>
  ) : null;
  return { addFromAnotherPhotoDialog, openAddFromAnotherPhoto };
}
