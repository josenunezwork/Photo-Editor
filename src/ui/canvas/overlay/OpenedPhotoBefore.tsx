import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';

import { crispPan } from '@/engine/crispPan';
import { chosenBefore, chosenBeforeOf } from '@/lib/effect/chosenBefore';
import type { EffectComparisonGeometry } from '@/lib/effect/effectComparison';
import { forgetOpenedPhoto, openedPhotoOf, type OpenedPhoto } from '@/lib/effect/openedPhoto';
import { openedPhotoPlacement } from '@/lib/effect/openedPhotoPlacement';
import type { Document } from '@/model/Document';
import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';

import { canvasCheckerAt } from './canvasChecker';
import { drawSquarePixels, wholeScreenPixelBox } from './evenPhotoPixels';

/** A second look soon after the first needs no second decode; after this long the picture's memory is given back. */
const KEEP_DECODED_MS = 20_000;

type Picture = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;
interface Decoded { readonly photo: OpenedPhoto; readonly picture: Promise<Picture>; release: number }
let decoded: Decoded | null = null;

function letGo(entry: Decoded): void {
  if (decoded === entry) decoded = null;
  void entry.picture.then((picture) => { if ('close' in picture) picture.close(); else picture.width = 0; }, () => undefined);
}

/** A PNG may come as its exact pixels, which a canvas takes but does not draw. */
async function drawable(file: File): Promise<Picture> {
  const { openImageFile } = await import('@/lib/image/open');
  const { bitmap } = await openImageFile(file);
  return bitmap instanceof ImageData ? createImageBitmap(bitmap) : bitmap as Picture;
}

function holdPicture(photo: OpenedPhoto): Decoded {
  if (decoded?.photo !== photo) {
    if (decoded) { window.clearTimeout(decoded.release); letGo(decoded); }
    decoded = { photo, release: 0, picture: drawable(photo.file) };
  }
  window.clearTimeout(decoded.release);
  return decoded;
}

/**
 * The picture halved until less than one more halving is left, each time by averaging, as the canvas shows a photo below
 * 100 %. Drawn down in one go it would keep grain that the After side has lost, and the two would seem to differ.
 */
function shrunkFor(picture: Picture, scale: number): Picture {
  let shrunk = picture;
  for (let left = scale; left <= 0.5 && shrunk.width > 1 && shrunk.height > 1; left *= 2) {
    const half = window.document.createElement('canvas');
    half.width = Math.ceil(shrunk.width / 2);
    half.height = Math.ceil(shrunk.height / 2);
    const context = half.getContext('2d');
    if (!context) return shrunk;
    context.imageSmoothingQuality = 'low';
    context.drawImage(shrunk, 0, 0, half.width, half.height);
    shrunk = half;
  }
  return shrunk;
}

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
  const [ready, setReady] = useState<{ photo: OpenedPhoto; picture: Picture } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shrunkRef = useRef<{ from: Picture; halvings: number; picture: Picture } | null>(null);

  useEffect(() => {
    if (!opened) return;
    let current = true;
    const held = holdPicture(opened);
    held.picture.then(
      (picture) => { if (current) setReady({ photo: opened, picture }); },
      () => {
        letGo(held);
        forgetOpenedPhoto(photoNow.id);
      },
    );
    return () => {
      current = false;
      setReady(null);
      held.release = window.setTimeout(() => { letGo(held); }, KEEP_DECODED_MS);
    };
  }, [opened, photoNow.id]);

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
    const since = chosen ? applied.slice(chosen.step ? applied.indexOf(chosen.step) + 1 || applied.length : 0) : applied;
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
