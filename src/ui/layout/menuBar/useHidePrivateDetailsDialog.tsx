import { useCallback, useState } from 'react';

import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { HidePrivateDetailsDialog } from './lazyMenuBarDialogs';

/** Lazy host for Edit ▸ Hide Private Details…, loaded only on first use. */
export function useHidePrivateDetailsDialog() {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const openHidePrivateDetails = useCallback(() => setDialog({ mounted: true, open: true }), []);
  const hidePrivateDetailsDialog = dialog.mounted ? (
    <SeparateSuspense>
      <HidePrivateDetailsDialog
        onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))}
        open={dialog.open}
      />
    </SeparateSuspense>
  ) : null;
  return { openHidePrivateDetails, hidePrivateDetailsDialog };
}
