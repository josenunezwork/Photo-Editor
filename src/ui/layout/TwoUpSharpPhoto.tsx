import { useCallback, useEffect, useRef, useState } from 'react';

import type { Document } from '@/model/Document';
import type { Viewport } from '@/model/EditorValueTypes';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import type { PhotoPart } from '@/ui/canvas/photoVersionPictures';

import type { BoxSize } from './twoUpView';

/** The tab's own picture is this long at most (`captureDocumentTabPreview`); up to that size it is sharp by itself. */
const TAB_PICTURE_EDGE = 1024;
/** The view rests this long before it is drawn again: a pan or a zoom in progress shows the picture it has. */
const REST_MS = 220;
/** An edit or a change of photos is under way: look again a little later. */
const BUSY_MS = 500;

/** What is in view of a photo, in whole photo pixels. Null when it lies outside. */
function partInView(viewport: Viewport, box: BoxSize, photo: BoxSize): PhotoPart['rect'] | null {
  const from = (pan: number, size: number) => Math.min(size, Math.max(0, Math.floor(-pan / viewport.zoom)));
  const to = (pan: number, length: number, size: number) => Math.min(size, Math.max(0, Math.ceil((length - pan) / viewport.zoom)));
  const x = from(viewport.panX, photo.width), y = from(viewport.panY, photo.height);
  const w = to(viewport.panX, box.width, photo.width) - x, h = to(viewport.panY, box.height, photo.height) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/**
 * The second photo as sharp as the canvas beside it, laid over the tab's small picture once the view rests. Without it a
 * zoomed pair compares a photo with a blur.
 */
export function TwoUpSharpPhoto({ box, onDrawn, tabId, viewport }: { box: BoxSize; onDrawn: () => void; tabId: string; viewport: Viewport }) {
  const document = useDocumentTabsStore((state) => state.tabs.find((tab) => tab.id === tabId)?.session?.document);
  const drawPart = useCanvasActionsView()?.drawPhotoPart;
  const drawRef = useRef(drawPart);
  drawRef.current = drawPart;
  const [drawn, setDrawn] = useState<(PhotoPart & { readonly document: Document }) | null>(null);
  const { panX, panY, zoom } = viewport;

  useEffect(() => {
    if (!document) return undefined;
    const scale = zoom * window.devicePixelRatio;
    const asked = partInView({ panX, panY, zoom }, box, document);
    if (!asked || Math.max(document.width, document.height) * scale <= TAB_PICTURE_EDGE) return undefined;
    let wanted = true;
    let timer = 0;
    const draw = async () => {
      const part = await drawRef.current?.(document, asked, scale, () => wanted).catch(() => null);
      if (!wanted) return;
      if (part) {
        setDrawn({ ...part, document });
        onDrawn();
      } else timer = window.setTimeout(() => { void draw(); }, BUSY_MS);
    };
    timer = window.setTimeout(() => { void draw(); }, REST_MS);
    return () => {
      wanted = false;
      window.clearTimeout(timer);
    };
  }, [box, document, onDrawn, panX, panY, zoom]);

  const place = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas || !drawn) return;
    const { data, height, width } = drawn.picture;
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), width, height), 0, 0);
  }, [drawn]);

  if (!drawn || drawn.document !== document) return null;
  const { rect } = drawn;
  return (
    <canvas aria-hidden="true" className="checkerboard pointer-events-none absolute left-0 top-0 max-w-none" data-two-up-sharp="true" ref={place}
      style={{ width: rect.w * zoom, height: rect.h * zoom, backgroundPosition: `${(-rect.x * zoom).toString()}px ${(-rect.y * zoom).toString()}px`,
        imageRendering: zoom > 1 && drawn.picture.width === rect.w ? 'pixelated' : undefined, transform: `translate(${(panX + rect.x * zoom).toString()}px, ${(panY + rect.y * zoom).toString()}px)` }} />
  );
}
