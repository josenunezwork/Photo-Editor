import { useCallback, useEffect, useState } from 'react';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { PanoramaDialog } from './lazyMenuBarDialogs';
import { OPEN_PANORAMA_EVENT } from './panoramaEvent';

/** File ▸ Join into a Panorama…, also reached from the chosen photos of a project. Its code loads on first use. */
export function usePanoramaDialog() {
  const [dialog, setDialog] = useState<{ readonly chosen: readonly LibraryDocumentRef[]; readonly open: boolean } | null>(null);
  const openPanorama = useCallback(() => setDialog({ chosen: [], open: true }), []);

  useEffect(() => {
    const onOpen = (event: Event) => setDialog({ chosen: (event as CustomEvent<readonly LibraryDocumentRef[]>).detail, open: true });
    window.addEventListener(OPEN_PANORAMA_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PANORAMA_EVENT, onOpen);
  }, []);

  const panoramaDialog = dialog ? (
    <SeparateSuspense>
      <PanoramaDialog {...dialog} onClose={() => setDialog({ ...dialog, open: false })} />
    </SeparateSuspense>
  ) : null;

  return { openPanorama, panoramaDialog };
}
