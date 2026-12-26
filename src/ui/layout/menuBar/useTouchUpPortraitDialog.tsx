import { useCallback, useState } from 'react';

import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { TouchUpPortraitDialog } from './lazyMenuBarDialogs';

/** Lazy host for Filter ▸ Touch Up Portrait…, loaded only on first use. */
export function useTouchUpPortraitDialog() {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const openTouchUpPortrait = useCallback(() => setDialog({ mounted: true, open: true }), []);
  const touchUpPortraitDialog = dialog.mounted ? (
    <SeparateSuspense>
      <TouchUpPortraitDialog
        onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))}
        open={dialog.open}
      />
    </SeparateSuspense>
  ) : null;
  return { openTouchUpPortrait, touchUpPortraitDialog };
}
