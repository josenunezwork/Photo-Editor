import { useCallback, useEffect, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { MovingPictureDialog, PhotoFilmDialog } from './lazyMenuBarDialogs';
import { OPEN_PHOTO_FILM_EVENT, type PhotoFilmLaunch } from './photoFilmEvent';

/** Lazy mount host for File ▸ Export Moving Picture… and File ▸ Make a Film… so both load only when opened. */
export function useMovingPictureDialog(applyTypedWords: () => boolean) {
  const [dialog, setDialog] = useState({ mounted: false, open: false });
  const [filmDialog, setFilmDialog] = useState<{ readonly launch: PhotoFilmLaunch; readonly open: boolean; readonly key: number } | null>(null);

  const openMovingPictureDialog = useCallback(() => {
    if (!applyTypedWords()) return;
    if (!useEditorStore.getState().document) return;
    setDialog({ mounted: true, open: true });
  }, [applyTypedWords]);

  useEffect(() => {
    const onOpenFilm = (event: Event) => {
      const detail = (event as CustomEvent<PhotoFilmLaunch | undefined>).detail ?? {};
      setFilmDialog((prev) => ({ launch: detail, open: true, key: (prev?.key ?? 0) + 1 }));
    };
    window.addEventListener(OPEN_PHOTO_FILM_EVENT, onOpenFilm);
    return () => window.removeEventListener(OPEN_PHOTO_FILM_EVENT, onOpenFilm);
  }, []);

  const movingPictureDialog = (
    <>
      {dialog.mounted ? (
        <SeparateSuspense>
          <MovingPictureDialog onOpenChange={(open) => setDialog((shown) => ({ ...shown, open }))} open={dialog.open} />
        </SeparateSuspense>
      ) : null}
      {filmDialog ? (
        <SeparateSuspense>
          <PhotoFilmDialog
            key={filmDialog.key}
            launch={filmDialog.launch}
            onOpenChange={(open) => setFilmDialog((shown) => (open ? shown : null))}
            open={filmDialog.open}
          />
        </SeparateSuspense>
      ) : null}
    </>
  );
  return { openMovingPictureDialog, movingPictureDialog };
}
