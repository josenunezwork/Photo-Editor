import { useCallback, useState } from 'react';

import { isPhotoFrame } from '@/lib/layer/photoFrame';
import { useEditorStore } from '@/state/editorStore';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { PhotoLayoutDialog } from './lazyMenuBarDialogs';

/** The one dialog behind New Collage from Photos and Change Photo Layout, loaded the first time either is chosen. */
export function usePhotoLayoutDialog() {
  const [dialog, setDialog] = useState({ change: false, mounted: false, open: false });
  const openNewFromPhotos = useCallback(() => setDialog({ change: false, mounted: true, open: true }), []);
  const openPhotoLayout = useCallback(() => setDialog({ change: true, mounted: true, open: true }), []);
  const hasPhotoLayout = useEditorStore((state) => (state.document?.layers.filter(isPhotoFrame).length ?? 0) > 1);
  const photoLayoutDialog = dialog.mounted ? (
    <SeparateSuspense>
      <PhotoLayoutDialog change={dialog.change} onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))} open={dialog.open} />
    </SeparateSuspense>
  ) : null;
  return { hasPhotoLayout, openNewFromPhotos, openPhotoLayout, photoLayoutDialog };
}
