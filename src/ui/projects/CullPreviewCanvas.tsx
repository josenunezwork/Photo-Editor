import { useEffect, useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react';

import type { PixelBuffer } from '@/lib/export/encode';

import { CULL_PREVIEW_ZOOM_IN, CULL_PREVIEW_ZOOM_OUT } from './cullPreviewCopy';

export interface CullZoomAnchor {
  readonly normX: number;
  readonly normY: number;
  readonly viewOffsetX: number;
  readonly viewOffsetY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Resolves the normalized image point and viewport offset to keep stationary
 * when entering 100% zoom. A direct click or a hover inside the fitted photo
 * anchors under the pointer; keyboard zoom without a hovered photo point
 * preserves the viewed centre.
 */
export function computeCullZoomAnchor(input: {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly viewportLeft: number;
  readonly viewportTop: number;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly pointer: { readonly clientX: number; readonly clientY: number } | null;
  readonly fromClick: boolean;
}): CullZoomAnchor {
  const { viewportWidth, viewportHeight, viewportLeft, viewportTop, imageWidth, imageHeight, pointer, fromClick } = input;
  const center: CullZoomAnchor = {
    normX: 0.5,
    normY: 0.5,
    viewOffsetX: Math.max(0, viewportWidth) / 2,
    viewOffsetY: Math.max(0, viewportHeight) / 2,
  };
  if (viewportWidth <= 0 || viewportHeight <= 0 || imageWidth <= 0 || imageHeight <= 0 || !pointer) {
    return center;
  }
  const scale = Math.min(viewportWidth / imageWidth, viewportHeight / imageHeight);
  const fitWidth = imageWidth * scale;
  const fitHeight = imageHeight * scale;
  if (fitWidth <= 0 || fitHeight <= 0) return center;
  const fitLeft = (viewportWidth - fitWidth) / 2;
  const fitTop = (viewportHeight - fitHeight) / 2;
  const localX = pointer.clientX - viewportLeft;
  const localY = pointer.clientY - viewportTop;
  const insideViewport = localX >= 0 && localX <= viewportWidth && localY >= 0 && localY <= viewportHeight;
  if (!insideViewport) return center;
  const insideFittedImage =
    localX >= fitLeft && localX <= fitLeft + fitWidth && localY >= fitTop && localY <= fitTop + fitHeight;
  if (!fromClick && !insideFittedImage) return center;
  return {
    normX: clamp((localX - fitLeft) / fitWidth, 0, 1),
    normY: clamp((localY - fitTop) / fitHeight, 0, 1),
    viewOffsetX: clamp(localX, 0, viewportWidth),
    viewOffsetY: clamp(localY, 0, viewportHeight),
  };
}

export function computeCullZoomScroll(
  anchor: CullZoomAnchor,
  imageWidth: number,
  imageHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { scrollLeft: number; scrollTop: number } {
  const maxLeft = Math.max(0, imageWidth - viewportWidth);
  const maxTop = Math.max(0, imageHeight - viewportHeight);
  return {
    scrollLeft: clamp(Math.round(anchor.normX * imageWidth - anchor.viewOffsetX), 0, maxLeft),
    scrollTop: clamp(Math.round(anchor.normY * imageHeight - anchor.viewOffsetY), 0, maxTop),
  };
}

export interface CullZoomPointerState {
  hover: { readonly clientX: number; readonly clientY: number } | null;
  click: { readonly clientX: number; readonly clientY: number } | null;
}

/** A definite viewport box fits portraits independently of the canvas's intrinsic bitmap size. */
export function CullPreviewCanvas({
  documentId,
  pixels,
  pointerRef,
  viewportRef,
  zoomed,
  onToggleZoom,
}: {
  documentId: string;
  pixels: PixelBuffer;
  pointerRef: RefObject<CullZoomPointerState>;
  viewportRef: RefObject<HTMLDivElement>;
  zoomed: boolean;
  onToggleZoom: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const anchorRef = useRef<CullZoomAnchor | null>(null);
  const userPannedRef = useRef(false);
  const suppressClickRef = useRef(false);
  const prevStateRef = useRef<{ documentId: string; zoomed: boolean; width: number; height: number }>({
    documentId,
    zoomed: false,
    width: pixels.width,
    height: pixels.height,
  });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    canvas.getContext('2d')?.putImageData(
      new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0,
    );
  }, [pixels]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const prev = prevStateRef.current;
    const sameDoc = prev.documentId === documentId;
    prevStateRef.current = { documentId, zoomed, width: pixels.width, height: pixels.height };

    if (!viewport) return;

    if (!zoomed) {
      anchorRef.current = null;
      if (pointerRef.current) pointerRef.current.click = null;
      userPannedRef.current = false;
      viewport.scrollLeft = 0;
      viewport.scrollTop = 0;
      return;
    }

    const rect = viewport.getBoundingClientRect();
    const vw = viewport.clientWidth || rect.width;
    const vh = viewport.clientHeight || rect.height;

    if (!prev.zoomed || !sameDoc) {
      const clickPointer = pointerRef.current?.click ?? null;
      if (pointerRef.current) pointerRef.current.click = null;
      const anchor = computeCullZoomAnchor({
        viewportWidth: vw,
        viewportHeight: vh,
        viewportLeft: rect.left,
        viewportTop: rect.top,
        imageWidth: pixels.width,
        imageHeight: pixels.height,
        pointer: clickPointer ?? pointerRef.current?.hover ?? null,
        fromClick: clickPointer !== null,
      });
      anchorRef.current = anchor;
      userPannedRef.current = false;
      const next = computeCullZoomScroll(anchor, pixels.width, pixels.height, vw, vh);
      viewport.scrollLeft = next.scrollLeft;
      viewport.scrollTop = next.scrollTop;
      return;
    }

    if (prev.width !== pixels.width || prev.height !== pixels.height) {
      const anchor: CullZoomAnchor =
        userPannedRef.current && prev.width > 0 && prev.height > 0
          ? {
              normX: clamp((viewport.scrollLeft + vw / 2) / prev.width, 0, 1),
              normY: clamp((viewport.scrollTop + vh / 2) / prev.height, 0, 1),
              viewOffsetX: vw / 2,
              viewOffsetY: vh / 2,
            }
          : anchorRef.current ?? { normX: 0.5, normY: 0.5, viewOffsetX: vw / 2, viewOffsetY: vh / 2 };
      anchorRef.current = anchor;
      const next = computeCullZoomScroll(anchor, pixels.width, pixels.height, vw, vh);
      viewport.scrollLeft = next.scrollLeft;
      viewport.scrollTop = next.scrollTop;
    }
  }, [documentId, pixels.height, pixels.width, pointerRef, viewportRef, zoomed]);

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!zoomed || event.button !== 0) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer events have no browser-registered pointer id to capture.
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: viewport.scrollLeft,
      startScrollTop: viewport.scrollTop,
      moved: false,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (pointerRef.current) {
      pointerRef.current.hover = { clientX: event.clientX, clientY: event.clientY };
    }
    const drag = dragRef.current;
    const viewport = viewportRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !viewport) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      userPannedRef.current = true;
    }
    if (drag.moved) {
      viewport.scrollLeft = drag.startScrollLeft - dx;
      viewport.scrollTop = drag.startScrollTop - dy;
    }
  };

  const handlePointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moved) {
      suppressClickRef.current = true;
    }
    dragRef.current = null;
  };

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      event.preventDefault();
      return;
    }
    if (!zoomed && event.detail > 0 && pointerRef.current) {
      pointerRef.current.click = { clientX: event.clientX, clientY: event.clientY };
    }
    onToggleZoom();
  };

  return (
    <div className={zoomed ? 'grid min-h-full min-w-full w-max place-items-center' : 'absolute inset-0'}>
      <button
        aria-label={zoomed ? CULL_PREVIEW_ZOOM_OUT : CULL_PREVIEW_ZOOM_IN}
        aria-pressed={zoomed}
        className={`focus-ring relative block select-none ${zoomed ? 'cursor-grab active:cursor-grabbing' : 'h-full w-full cursor-zoom-in'}`}
        onClick={handleClick}
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        style={zoomed ? { width: pixels.width, height: pixels.height } : undefined}
        type="button"
      >
        <canvas
          className="absolute inset-0 h-full w-full object-contain"
          data-cull-preview-canvas="true"
          data-cull-preview-zoom={zoomed ? '100' : 'fit'}
          ref={canvasRef}
        />
      </button>
    </div>
  );
}
