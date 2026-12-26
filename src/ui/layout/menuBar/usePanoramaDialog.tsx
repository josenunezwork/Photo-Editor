import { useCallback, useEffect, useState } from 'react';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { PanoramaDialog } from './lazyMenuBarDialogs';
import { OPEN_PANORAMA_EVENT } from './panoramaEvent';

/** Lazy host for File ▸ Join into a Panorama… (also reachable from selected project photos), loaded only on first use. */
export function usePanoramaDialog() {
  const [dialog, setDialog] = useState<{
    readonly mounted: boolean;
    readonly open: boolean;
    readonly projectRefs: readonly LibraryDocumentRef[] | null;
  }>({ mounted: false, open: false, projectRefs: null });

  const openPanorama = useCallback(() => {
    setDialog({ mounted: true, open: true, projectRefs: null });
  }, []);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ readonly refs?: readonly LibraryDocumentRef[] }>).detail;
      const refs = detail?.refs && detail.refs.length > 0 ? detail.refs : null;
      setDialog({ mounted: true, open: true, projectRefs: refs });
    };
    window.addEventListener(OPEN_PANORAMA_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PANORAMA_EVENT, onOpen);
  }, []);

  const panoramaDialog = dialog.mounted ? (
    <SeparateSuspense>
      <PanoramaDialog
        initialProjectRefs={dialog.projectRefs}
        onOpenChange={(open) => setDialog((shown) => ({ ...shown, open, ...(open ? {} : { projectRefs: null }) }))}
        open={dialog.open}
      />
    </SeparateSuspense>
  ) : null;

  return { openPanorama, panoramaDialog };
}
