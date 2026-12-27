import { useCallback, useEffect, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { retryableSurface, SeparateSuspense } from '@/ui/layout/LazySurfaceBoundary';

import { subscribeBeforeAfterOpen } from './beforeAfterDialogState';
import { MovingPictureDialog, PhotoFilmDialog } from './lazyMenuBarDialogs';
import { OPEN_PHOTO_FILM_EVENT, type PhotoFilmLaunch } from './photoFilmEvent';

const BeforeAfterDialog = retryableSurface(
  async () => ({ default: (await import('@/ui/dialogs/BeforeAfterDialog')).BeforeAfterDialog }),
  'Export Before and After',
  'dialog',
  { widthClass: 'w-[min(880px,calc(100vw-24px))]', rows: 8 },
);

/** Mounts the three windows that write films (Moving Picture, Before and After, Make a Film), each loaded only when opened. */
export function useMovingPictureDialog(applyTypedWords: () => boolean) {
  const [movingDialog, setMovingDialog] = useState({ mounted: false, open: false });
  const [beforeAfterDialog, setBeforeAfterDialog] = useState({ mounted: false, open: false });
  const [filmDialog, setFilmDialog] = useState<{ readonly launch: PhotoFilmLaunch; readonly open: boolean; readonly key: number } | null>(null);

  const openMovingPictureDialog = useCallback(() => {
    if (!applyTypedWords()) return;
    if (!useEditorStore.getState().document) return;
    setMovingDialog({ mounted: true, open: true });
  }, [applyTypedWords]);

  useEffect(() => subscribeBeforeAfterOpen(() => {
    if (!applyTypedWords()) return;
    if (!useEditorStore.getState().document) return;
    setBeforeAfterDialog({ mounted: true, open: true });
  }), [applyTypedWords]);

  useEffect(() => {
    const onOpenFilm = (event: Event) => {
      const detail = (event as CustomEvent<PhotoFilmLaunch | undefined>).detail ?? {};
      setFilmDialog((prev) => ({ launch: detail, open: true, key: (prev?.key ?? 0) + 1 }));
    };
    window.addEventListener(OPEN_PHOTO_FILM_EVENT, onOpenFilm);
    return () => window.removeEventListener(OPEN_PHOTO_FILM_EVENT, onOpenFilm);
  }, []);

  const movingPictureDialog = movingDialog.mounted || beforeAfterDialog.mounted || filmDialog ? (
    <>
      {movingDialog.mounted ? (
        <SeparateSuspense>
          <MovingPictureDialog
            onOpenChange={(open) => setMovingDialog((shown) => ({ ...shown, open }))}
            open={movingDialog.open}
          />
        </SeparateSuspense>
      ) : null}
      {beforeAfterDialog.mounted ? (
        <SeparateSuspense>
          <BeforeAfterDialog
            onOpenChange={(open) => setBeforeAfterDialog((shown) => ({ ...shown, open }))}
            open={beforeAfterDialog.open}
          />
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
  ) : null;
  return { openMovingPictureDialog, movingPictureDialog };
}
