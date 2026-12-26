import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';

import { crispPan } from '@/engine/crispPan';
import { chosenBefore, chosenBeforeOf } from '@/lib/effect/chosenBefore';
import type { EffectComparisonGeometry } from '@/lib/effect/effectComparison';
import { forgetOpenedPhoto, openedPhotoOf, type OpenedPhoto } from '@/lib/effect/openedPhoto';
import {
  acquireOpenedPhotoPicture,
  chosenBeforeCommands,
  releasePictureSurface,
  shrunkFor,
  type OpenedPhotoPicture,
} from '@/lib/effect/openedPhotoPicture';
import { openedPhotoPlacement } from '@/lib/effect/openedPhotoPlacement';
import type { Document } from '@/model/Document';
import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';

import { canvasCheckerAt } from './canvasChecker';
import { drawSquarePixels, wholeScreenPixelBox } from './evenPhotoPixels';

/**
 * The Before side of Before and After, and the held peek: the file as it was opened, or the photo at a step of History a
 * person chose, laid through every crop, turn and resize since. Display only, and drawn at the size of the screen, as
 * the canvas draws the After side: where nothing was changed, the two are the same picture. Until the file is decoded,
 * the canvas below shows the photo without its effects.
 */
export function OpenedPhotoBefore({ canvasSize: { dpr }, document: photoNow, geometry: { beforeRect, visibleDocumentRect: shown }, viewport }: Readonly<{
  canvasSize: CanvasSize; document: Document; geometry: EffectComparisonGeometry; viewport: Viewport;
}>) {
  const chosen = useStore(chosenBefore, () => chosenBeforeOf(photoNow.id));
  const opened = chosen ? null : openedPhotoOf(photoNow.id);
  const applied = useEditorStore((state) => state.history.undoStack);
  const [ready, setReady] = useState<{ photo: OpenedPhoto; picture: OpenedPhotoPicture } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shrunkRef = useRef<{ from: OpenedPhotoPicture; halvings: number; picture: OpenedPhotoPicture } | null>(null);

  useEffect(() => {
    if (!opened) return;
    let current = true;
    const held = acquireOpenedPhotoPicture(opened);
    held.picture.then(
      (picture) => { if (current) setReady({ photo: opened, picture }); },
      () => {
        held.forget();
        forgetOpenedPhoto(photoNow.id);
      },
    );
    return () => {
      current = false;
      setReady(null);
      held.release();
    };
  }, [opened, photoNow.id]);

  useEffect(() => () => {
    const prev = shrunkRef.current;
    if (prev && prev.picture !== prev.from) releasePictureSurface(prev.picture);
    shrunkRef.current = null;
  }, []);

  const picture = chosen?.picture ?? (ready && ready.photo === opened ? ready.picture : null);
  const from = chosen ?? opened;
  // On whole screen pixels: the browser moves a canvas that starts between two, and blurs or shifts what is on it.
  const { left, top, width, height } = wholeScreenPixelBox(shown, dpr);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || !picture || !from) return;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const since = chosenBeforeCommands(chosen, applied);
    const place = openedPhotoPlacement({ w: from.width, h: from.height }, { w: photoNow.width, h: photoNow.height }, since);
    const [panX, panY] = crispPan(viewport, dpr);
    const onScreen = (x: number, y: number) => {
      const at = place({ x, y });
      return { x: (at.x * viewport.zoom + panX - left) * dpr, y: (at.y * viewport.zoom + panY - top) * dpr };
    };
    const origin = onScreen(0, 0), right = onScreen(from.width, 0), down = onScreen(0, from.height);
    context.setTransform(
      (right.x - origin.x) / picture.width, (right.y - origin.y) / picture.width,
      (down.x - origin.x) / picture.height, (down.y - origin.y) / picture.height, origin.x, origin.y,
    );
    const scale = Math.hypot(right.x - origin.x, right.y - origin.y) / picture.width;
    // From 100 % on the canvas shows the photo's own pixels as squares. A picture kept smaller (`KEPT_EDGE`) has none to
    // show, and one resized to fewer pixels since has several in each of them; both are smoothed.
    if (viewport.zoom >= 1 && scale > 0.999 && picture.width === from.width) {
      drawSquarePixels(context, picture);
      return;
    }
    const halvings = Math.max(0, Math.floor(-Math.log2(scale)));
    if (shrunkRef.current?.from !== picture || shrunkRef.current.halvings !== halvings) {
      const prev = shrunkRef.current;
      if (prev && prev.picture !== prev.from) releasePictureSurface(prev.picture);
      shrunkRef.current = { from: picture, halvings, picture: shrunkFor(picture, scale) };
    }
    context.drawImage(shrunkRef.current.picture, 0, 0, picture.width, picture.height);
  }, [applied, chosen, dpr, from, height, left, photoNow.height, photoNow.width, picture, top, viewport, width]);

  if (!picture) return null;
  // The photo may cover its outermost screen pixels in part. The transparency squares end before them, or they would show there as a line.
  return (
    <div aria-hidden="true" className="pointer-events-none absolute z-[11] overflow-hidden" data-opened-photo-before="true"
      style={{ left: beforeRect.left, top: beforeRect.top, width: beforeRect.width, height: beforeRect.height,
        padding: 1 / dpr, backgroundClip: 'content-box', ...canvasCheckerAt(beforeRect.left, beforeRect.top) }}>
      <canvas className="absolute max-w-none" ref={canvasRef} style={{ left: left - beforeRect.left, top: top - beforeRect.top, width, height }} />
    </div>
  );
}
