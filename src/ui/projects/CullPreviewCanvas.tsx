import { useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react';

import { useScrollViewportPan } from '@/ui/hooks/useScrollViewportPan';
import type { PixelBuffer } from '@/lib/export/exportFormats';

import { CULL_PREVIEW_ZOOM_IN, CULL_PREVIEW_ZOOM_OUT } from './cullPreviewCopy';

export interface CullZoomPosition {
  readonly normX: number;
  readonly normY: number;
}

export interface CullZoomAnchor extends CullZoomPosition {
  readonly viewOffsetX: number;
  readonly viewOffsetY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function readCullZoomPosition(viewport: HTMLDivElement | null): CullZoomPosition | null {
  const canvas = viewport?.querySelector<HTMLCanvasElement>('[data-cull-preview-zoom="100"]');
  // The box, not the bitmap: a fitted preview stands in at the photo's full size until its own pixels arrive.
  const width = Number(canvas?.dataset.cullBoxWidth);
  const height = Number(canvas?.dataset.cullBoxHeight);
  if (!viewport || !(width > 0) || !(height > 0)) return null;
  const { clientWidth, clientHeight, scrollLeft, scrollTop } = viewport;
  if (clientWidth <= 0 || clientHeight <= 0) return null;
  return {
    normX: clamp((scrollLeft + Math.min(clientWidth, width) / 2) / width, 0, 1),
    normY: clamp((scrollTop + Math.min(clientHeight, height) / 2) / height, 0, 1),
  };
}

/** Puts `position` at the middle of a zoomed viewport; as near as the photo's edges allow. */
export function applyCullZoomPosition(viewport: HTMLDivElement | null, position: CullZoomPosition): void {
  const canvas = viewport?.querySelector<HTMLCanvasElement>('[data-cull-preview-zoom="100"]');
  if (!viewport || !canvas) return;
  const { clientWidth, clientHeight } = viewport;
  const next = computeCullZoomScroll(
    { ...position, viewOffsetX: clientWidth / 2, viewOffsetY: clientHeight / 2 },
    Number(canvas.dataset.cullBoxWidth), Number(canvas.dataset.cullBoxHeight), clientWidth, clientHeight,
  );
  viewport.scrollLeft = next.scrollLeft;
  viewport.scrollTop = next.scrollTop;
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
  fullSize,
  pixels,
  pointerRef,
  viewportRef,
  position,
  zoomed,
  onSelect,
  onToggleZoom,
  selectLabel,
}: {
  documentId: string;
  /** The photo's own size while `pixels` is only its fitted preview, so 100% is 100% from the first frame. */
  fullSize?: { readonly width: number; readonly height: number };
  pixels: PixelBuffer;
  pointerRef: RefObject<CullZoomPointerState>;
  viewportRef: RefObject<HTMLDivElement>;
  position: CullZoomPosition | null;
  zoomed: boolean;
  onSelect?: () => void;
  onToggleZoom: () => void;
  selectLabel?: string;
}) {
  const { width: boxWidth, height: boxHeight } = fullSize ?? pixels;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const anchorRef = useRef<CullZoomAnchor | null>(null);
  const userPannedRef = useRef(false);
  const prevStateRef = useRef<{ documentId: string; zoomed: boolean; width: number; height: number }>({
    documentId,
    zoomed: false,
    width: boxWidth,
    height: boxHeight,
  });
  const pan = useScrollViewportPan(viewportRef, zoomed, () => { userPannedRef.current = true; });

  // Before paint: setting the canvas size clears it, so a passive effect would show one empty frame between photos.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { buffer, byteOffset, byteLength } = pixels.data;
    // A view, not a copy: a full-size photo is tens of MB. ImageData refuses shared memory, so that alone is copied.
    const bytes = buffer instanceof ArrayBuffer
      ? new Uint8ClampedArray(buffer, byteOffset, byteLength) : new Uint8ClampedArray(pixels.data);
    canvas.getContext('2d')?.putImageData(new ImageData(bytes, pixels.width, pixels.height), 0, 0);
  }, [pixels]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const prev = prevStateRef.current;
    const sameDoc = prev.documentId === documentId;
    prevStateRef.current = { documentId, zoomed, width: boxWidth, height: boxHeight };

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
    const carriedAnchor = position ? { ...position, viewOffsetX: vw / 2, viewOffsetY: vh / 2 } : null;

    if (!prev.zoomed || !sameDoc) {
      const clickPointer = pointerRef.current?.click ?? null;
      if (pointerRef.current) pointerRef.current.click = null;
      const anchor = carriedAnchor ?? computeCullZoomAnchor({
        viewportWidth: vw,
        viewportHeight: vh,
        viewportLeft: rect.left,
        viewportTop: rect.top,
        imageWidth: boxWidth,
        imageHeight: boxHeight,
        pointer: clickPointer ?? pointerRef.current?.hover ?? null,
        fromClick: clickPointer !== null,
      });
      anchorRef.current = anchor;
      userPannedRef.current = false;
      const next = computeCullZoomScroll(anchor, boxWidth, boxHeight, vw, vh);
      viewport.scrollLeft = next.scrollLeft;
      viewport.scrollTop = next.scrollTop;
      return;
    }

    if (prev.width !== boxWidth || prev.height !== boxHeight) {
      const anchor: CullZoomAnchor =
        userPannedRef.current && prev.width > 0 && prev.height > 0
          ? {
              normX: clamp((viewport.scrollLeft + vw / 2) / prev.width, 0, 1),
              normY: clamp((viewport.scrollTop + vh / 2) / prev.height, 0, 1),
              viewOffsetX: vw / 2,
              viewOffsetY: vh / 2,
            }
          : carriedAnchor ?? anchorRef.current ?? { normX: 0.5, normY: 0.5, viewOffsetX: vw / 2, viewOffsetY: vh / 2 };
      anchorRef.current = anchor;
      const next = computeCullZoomScroll(anchor, boxWidth, boxHeight, vw, vh);
      viewport.scrollLeft = next.scrollLeft;
      viewport.scrollTop = next.scrollTop;
    }
  }, [boxHeight, boxWidth, documentId, pointerRef, position, viewportRef, zoomed]);

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (pointerRef.current) pointerRef.current.hover = { clientX: event.clientX, clientY: event.clientY };
    pan.onPointerMove(event);
  };

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (pan.consumeClick()) {
      event.preventDefault();
      return;
    }
    if (onSelect) {
      onSelect();
      return;
    }
    if (!zoomed && event.detail > 0 && pointerRef.current) {
      pointerRef.current.click = { clientX: event.clientX, clientY: event.clientY };
    }
    onToggleZoom();
  };

  return (
    <div className={zoomed ? 'grid min-h-full min-w-full w-max place-items-center' : 'absolute inset-0'}>
      {/* Scroll restoration needs the native-size box as soon as the pixels change. */}
      <button
        aria-label={selectLabel ?? (zoomed ? CULL_PREVIEW_ZOOM_OUT : CULL_PREVIEW_ZOOM_IN)}
        aria-pressed={onSelect ? undefined : zoomed}
        className={`focus-ring relative block select-none transition-none ${zoomed ? 'cursor-grab active:cursor-grabbing' : `h-full w-full ${onSelect ? 'cursor-pointer' : 'cursor-zoom-in'}`}`}
        onClick={handleClick}
        onPointerCancel={pan.onPointerCancel}
        onPointerDown={pan.onPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={pan.onPointerUp}
        style={zoomed ? { width: boxWidth, height: boxHeight } : undefined}
        type="button"
      >
        <canvas
          className="absolute inset-0 h-full w-full object-contain"
          data-cull-box-height={boxHeight}
          data-cull-box-width={boxWidth}
          data-cull-preview-canvas="true"
          data-cull-preview-zoom={zoomed ? '100' : 'fit'}
          height={pixels.height}
          ref={canvasRef}
          width={pixels.width}
        />
      </button>
    </div>
  );
}
