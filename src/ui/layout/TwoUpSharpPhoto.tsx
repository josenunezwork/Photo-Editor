import { useCallback, useEffect, useRef, useState } from 'react';

import { crispPan, photoPixelsMeetWithinScreenPixels } from '@/engine/crispPan';
import type { Document } from '@/model/Document';
import type { Viewport } from '@/model/EditorValueTypes';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { canvasCheckerAt } from '@/ui/canvas/overlay/canvasChecker';
import { drawEvenPixels, wholeScreenPixelBox, type PictureBox } from '@/ui/canvas/overlay/evenPhotoPixels';
import type { PhotoPart } from '@/ui/canvas/photoVersionPictures';

import type { BoxSize } from './twoUpView';

/** The tab's own picture is this long at most (`captureDocumentTabPreview`); up to that size it is sharp by itself. */
const TAB_PICTURE_EDGE = 1024;
/** The view rests this long before it is drawn again: a pan or a zoom in progress shows the picture it has. */
const REST_MS = 220;
/** An edit or a change of photos is under way: look again a little later. After a photo that could not be drawn, twice as long each time. */
const BUSY_MS = 500;

/** What is in view of a photo, in whole photo pixels. Null when it lies outside. */
function partInView(viewport: Viewport, box: BoxSize, photo: BoxSize): PhotoPart['rect'] | null {
  const from = (pan: number, size: number) => Math.min(size, Math.max(0, Math.floor(-pan / viewport.zoom)));
  const to = (pan: number, length: number, size: number) => Math.min(size, Math.max(0, Math.ceil((length - pan) / viewport.zoom)));
  const x = from(viewport.panX, photo.width), y = from(viewport.panY, photo.height);
  const w = to(viewport.panX, box.width, photo.width) - x, h = to(viewport.panY, box.height, photo.height) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

interface Drawn extends PhotoPart {
  readonly document: Document;
  /** The view it was drawn for, where the part lay in it, and the canvas around that. */
  readonly view: Viewport; readonly at: PictureBox; readonly box: PictureBox;
  /** Drawn at the size of the screen, because the photo's pixels end within its pixels at this zoom. */
  readonly even: boolean;
}

function placeOf({ picture, rect }: PhotoPart, viewport: Viewport): Pick<Drawn, 'at' | 'box' | 'even' | 'view'> {
  const { zoom } = viewport, dpr = window.devicePixelRatio;
  const [panX, panY] = crispPan(viewport, dpr);
  const at = { left: panX + rect.x * zoom, top: panY + rect.y * zoom, width: rect.w * zoom, height: rect.h * zoom };
  const even = picture.width === rect.w && photoPixelsMeetWithinScreenPixels(zoom, dpr);
  return { at, box: even ? wholeScreenPixelBox(at, dpr) : at, even, view: { panX, panY, zoom } };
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
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const { panX, panY, zoom } = viewport;

  useEffect(() => {
    if (!document) return undefined;
    const scale = zoom * window.devicePixelRatio;
    const asked = partInView({ panX, panY, zoom }, box, document);
    if (!asked || Math.max(document.width, document.height) * scale <= TAB_PICTURE_EDGE) return undefined;
    let wanted = true;
    let timer = 0;
    let wait = BUSY_MS;
    const draw = async () => {
      const part = await drawRef.current?.(document, asked, scale, () => wanted).catch(() => { wait *= 2; return null; });
      if (!wanted) return;
      if (part) {
        setDrawn({ ...part, document, ...placeOf(part, { panX, panY, zoom }) });
        onDrawn();
      } else timer = window.setTimeout(() => { void draw(); }, wait);
    };
    timer = window.setTimeout(() => { void draw(); }, REST_MS);
    return () => {
      wanted = false;
      window.clearTimeout(timer);
    };
  }, [box, document, onDrawn, panX, panY, zoom]);

  const place = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas || !drawn) return;
    const { at, box: shown, even, picture: { data, height, width } } = drawn;
    const own = even ? window.document.createElement('canvas') : canvas;
    own.width = width;
    own.height = height;
    own.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), width, height), 0, 0);
    if (even) drawEvenPixels(canvas, own, at, shown, window.devicePixelRatio);
  }, [drawn]);

  if (!drawn || drawn.document !== document) return null;
  // The view may have moved on since it was drawn; the picture goes along.
  const { box: shown, even, picture, rect, view } = drawn;
  const scale = zoom / view.zoom;
  const left = (shown.left - view.panX) * scale, top = (shown.top - view.panY) * scale;
  return (
    <canvas aria-hidden="true" className="pointer-events-none absolute left-0 top-0 max-w-none" data-two-up-sharp="true" ref={place}
      style={{ width: shown.width * scale, height: shown.height * scale, ...canvasCheckerAt(panX + left, panY + top),
        imageRendering: zoom >= 1 && !even && picture.width === rect.w ? 'pixelated' : undefined, transform: `translate(${(panX + left).toString()}px, ${(panY + top).toString()}px)` }} />
  );
}
