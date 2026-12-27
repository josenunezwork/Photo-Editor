import { useCallback, useEffect, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { subscribeFilmWindows, type PhotoFilmLaunch } from './filmWindows';
import { BeforeAfterDialog, MovingPictureDialog, PhotoFilmDialog } from './lazyMenuBarDialogs';

/** Mounts the three windows that write films (Moving Picture, Before and After, Make a Film), each loaded only when opened. */
export function useMovingPictureDialog(applyTypedWords: () => boolean) {
  // Undefined until first opened; then the window stays mounted, open or not.
  const [moving, setMoving] = useState<boolean>();
  const [beforeAfter, setBeforeAfter] = useState<boolean>();
  const [film, setFilm] = useState<{ readonly launch: PhotoFilmLaunch } | null>(null);

  const openForDocument = useCallback((setOpen: (open: boolean) => void) => {
    if (applyTypedWords() && useEditorStore.getState().document) setOpen(true);
  }, [applyTypedWords]);
  const openMovingPictureDialog = useCallback(() => openForDocument(setMoving), [openForDocument]);

  useEffect(() => subscribeFilmWindows((request) => {
    if (request === 'before-after') openForDocument(setBeforeAfter);
    else setFilm({ launch: request });
  }), [openForDocument]);

  const movingPictureDialog = (
    <SeparateSuspense>
      {moving === undefined ? null : <MovingPictureDialog onOpenChange={setMoving} open={moving} />}
      {beforeAfter === undefined ? null : <BeforeAfterDialog onOpenChange={setBeforeAfter} open={beforeAfter} />}
      {film ? <PhotoFilmDialog launch={film.launch} onOpenChange={(open) => { if (!open) setFilm(null); }} open /> : null}
    </SeparateSuspense>
  );
  return { openMovingPictureDialog, movingPictureDialog };
}
