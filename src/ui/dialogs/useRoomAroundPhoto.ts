import { useCallback, useEffect, useRef, type RefObject } from 'react';

import type { TrimRect } from '@/lib/document/trimScan';
import { canvasFitMargins } from '@/lib/shell/canvasFitInsets';
import { finishViewportGlide, glideViewportChange } from '@/lib/shell/viewportGlide';
import type { Viewport } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';

import { isOverCanvas, isPhotoSheetBackdrop, PHOTO_RULER_LEFT, PHOTO_RULER_TOP } from './photoSheet';

/** The share of the clear canvas the photo and its new frame take; the rest is room to pull an edge outward. */
const FILLED = 0.76;
/** An edge closer than this to the end of the clear canvas is hard to grab. */
const LEAST_ROOM = 24;
/** Smaller than this share of its best size, the frame is shown larger again. */
const TOO_SMALL = 0.62;
/** A strip beside the sheet narrower than this share of the canvas is no place for the photo. */
const LEAST_STRIP = 0.35;
/** Long enough for a figure to be typed without the view following every digit. */
const SETTLE_MS = 220;
/** After this the resize is taken to have been refused, and the view goes back. */
const APPLY_WAIT_MS = 8000;

interface Box { height: number; left: number; top: number; width: number }

/** The part of the canvas the sheet leaves free, in workspace pixels. */
function clearCanvas(sheet: HTMLElement | null): Box | null {
  const box = globalThis.document.getElementById('canvas-workspace')?.getBoundingClientRect();
  if (!box) return null;
  const { canvasSize, showRulers } = useEditorStore.getState();
  const margins = canvasFitMargins(canvasSize, LEAST_ROOM);
  const top = Math.max(margins.top, showRulers ? PHOTO_RULER_TOP : 0);
  const start = showRulers ? PHOTO_RULER_LEFT : 0;
  const cover = sheet?.getBoundingClientRect();
  const strips = cover ? [
    { left: start, width: Math.min(box.width, cover.left - box.left) - start },
    { left: Math.max(start, cover.right - box.left), width: box.width - Math.max(start, cover.right - box.left) },
  ] : [];
  const widest = strips.sort((a, b) => b.width - a.width)[0];
  const strip = widest && widest.width >= box.width * LEAST_STRIP ? widest : { left: start, width: box.width - start };
  return { ...strip, height: Math.max(1, box.height - top - margins.bottom), top };
}

/** The view that shows all of `shown` with room round it, or null where the present one already does. */
function viewWithRoom(shown: TrimRect, area: Box, view: Viewport): Viewport | null {
  const best = Math.min(area.width * FILLED / shown.width, area.height * FILLED / shown.height);
  const left = view.panX + shown.x * view.zoom - area.left;
  const top = view.panY + shown.y * view.zoom - area.top;
  const fits = left >= LEAST_ROOM && top >= LEAST_ROOM
    && left + shown.width * view.zoom <= area.width - LEAST_ROOM && top + shown.height * view.zoom <= area.height - LEAST_ROOM;
  // A small photo is not blown up past its own pixels to fill the canvas.
  const zoom = Math.min(best, Math.max(1, view.zoom));
  if (fits && view.zoom >= zoom * TOO_SMALL) return null;
  return {
    panX: Math.round(area.left + (area.width - shown.width * zoom) / 2 - shown.x * zoom),
    panY: Math.round(area.top + (area.height - shown.height * zoom) / 2 - shown.y * zoom),
    zoom,
  };
}

/** The workspace can refuse view changes for a moment (an automation run holds it); the view then stays as it is. */
function changeView(change: () => void, glide = true): void {
  try {
    if (glide) glideViewportChange(useEditorStore.getState, change);
    else change();
  } catch { /* As above. */ }
}

/**
 * While the sheet is open, the photo and its new frame stand clear of it with room to pull an edge outward; the wheel
 * still zooms, and from then on the view is the person's. Only the view moves, and closing puts it back. Returns what
 * to call when the size is applied, so the new canvas takes over exactly where its frame was drawn.
 */
export function useRoomAroundPhoto({ frame, holdStill, open, photo, sheetRef }: {
  /** The new canvas, in the photo's own pixels. */
  frame: TrimRect;
  /** An edge is in the hand: the view waits. */
  holdStill: boolean;
  open: boolean;
  photo: { readonly height: number; readonly width: number };
  sheetRef: RefObject<HTMLElement>;
}): (applied: TrimRect) => void {
  const applied = useRef<TrimRect | null>(null);
  const taken = useRef(false);
  const first = useRef(true);

  useEffect(() => {
    if (!open) return;
    finishViewportGlide();
    const { document: source, viewport: before, viewportFollowsCanvas: follows } = useEditorStore.getState();
    applied.current = null;
    taken.current = false;
    first.current = true;
    const putBack = (view: Viewport) => {
      if (taken.current) return;
      const { fitToWindow, setViewport } = useEditorStore.getState();
      changeView(() => { if (follows) fitToWindow(); else setViewport(view); });
    };
    const wheel = (event: WheelEvent) => {
      if (!isPhotoSheetBackdrop(event.target) || !isOverCanvas(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
      taken.current = true;
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };
    window.addEventListener('wheel', wheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('wheel', wheel, true);
      const canvas = applied.current;
      if (!canvas) { putBack(before); return; }
      // The resize lands later. The photo must not jump when its corner moves, so the pan takes up the difference.
      const stop = useEditorStore.subscribe((state) => {
        if (state.document?.id === source?.id && state.document?.width === source?.width && state.document?.height === source?.height) return;
        done();
        if (state.document?.id !== source?.id || state.document?.width !== canvas.width || state.document.height !== canvas.height) return;
        const { panX, panY, zoom } = state.viewport;
        changeView(() => state.setViewport({ panX: panX + canvas.x * zoom, panY: panY + canvas.y * zoom }), false);
        window.requestAnimationFrame(() => putBack({
          panX: before.panX + canvas.x * before.zoom, panY: before.panY + canvas.y * before.zoom, zoom: before.zoom,
        }));
      });
      const refused = window.setTimeout(() => { done(); putBack(before); }, APPLY_WAIT_MS);
      function done() { stop(); window.clearTimeout(refused); }
    };
  }, [open]);

  const x = Math.min(0, frame.x);
  const y = Math.min(0, frame.y);
  const width = Math.max(photo.width, frame.x + frame.width) - x;
  const height = Math.max(photo.height, frame.y + frame.height) - y;
  useEffect(() => {
    if (!open || holdStill) return;
    const show = () => {
      first.current = false;
      if (taken.current) return;
      const area = clearCanvas(sheetRef.current);
      const next = area && viewWithRoom({ height, width, x, y }, area, useEditorStore.getState().viewport);
      if (next) changeView(() => useEditorStore.getState().setViewport(next));
    };
    const timer = window.setTimeout(show, first.current ? 0 : SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [height, holdStill, open, sheetRef, width, x, y]);

  return useCallback((canvas: TrimRect) => { applied.current = canvas; }, []);
}
