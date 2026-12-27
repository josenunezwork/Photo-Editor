import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import type { Point } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

import { isOverCanvas, isPhotoSheetBackdrop, photoPointAt } from './photoSheet';

/** What a person does on the photo while a photo sheet is open. Points are in the photo's pixels. */
export interface PhotoPress {
  /** The pointer moves over the canvas without a press, or it has left the canvas. `at` is null beside the photo. */
  readonly onHover: (at: Point | null, isHere: boolean) => void;
  readonly onDown: (at: Point, keys: { readonly shift: boolean; readonly alt: boolean }) => void;
  /** `isDrag` is false until the press has gone further than a click does. The point may lie beside the photo. */
  readonly onMove: (at: Point, isDrag: boolean) => void;
  readonly onUp: (isDrag: boolean) => void;
  /** Escape, or the pointer was taken away: nothing of this press counts. */
  readonly onCancel: () => void;
}

/** A press that moves this far is a drag. */
const DRAGS_PX = 5;

const workspace = (): HTMLElement | null => globalThis.document.getElementById('canvas-workspace');

/** Where the canvas lies in the window, kept up to date. */
export function useCanvasBox(): DOMRect | undefined {
  const [box, setBox] = useState(() => workspace()?.getBoundingClientRect());
  useEffect(() => {
    const update = () => setBox(workspace()?.getBoundingClientRect());
    update();
    const canvas = workspace(), observer = canvas && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (canvas) observer?.observe(canvas);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);
  return box;
}

/** Takes the presses on `surface`, which lies over the canvas, before the sheet sees them. The wheel still zooms the photo. */
export function usePhotoPress(surface: RefObject<HTMLElement | null>, press: PhotoPress): void {
  const live = useRef(press);
  const ownerId = `photo-press:${useId()}`;
  useLayoutEffect(() => { live.current = press; });

  useEffect(() => {
    publishSelectionOverlayActive(ownerId, true);
    return () => publishSelectionOverlayActive(ownerId, false);
  }, [ownerId]);

  useEffect(() => {
    let held: { readonly pointerId: number; readonly x: number; readonly y: number; isDrag: boolean } | null = null;
    const isOnCanvas = (event: MouseEvent) => (event.target === surface.current || isPhotoSheetBackdrop(event.target)) && isOverCanvas(event.clientX, event.clientY);
    const cancel = () => {
      if (!held) return;
      held = null;
      live.current.onCancel();
    };

    const down = (event: PointerEvent) => {
      if (!isOnCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const at = photoPointAt(event.clientX, event.clientY);
      if (held || !at || event.button !== 0 || !event.isPrimary) return;
      held = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, isDrag: false };
      live.current.onDown(at, { shift: event.shiftKey, alt: event.altKey });
    };
    const move = (event: PointerEvent) => {
      if (!held) {
        const isHere = isOnCanvas(event);
        live.current.onHover(isHere ? photoPointAt(event.clientX, event.clientY) : null, isHere);
        return;
      }
      if (event.pointerId !== held.pointerId) return;
      if (event.buttons === 0) { cancel(); return; }
      event.preventDefault();
      const box = workspace()?.getBoundingClientRect(), { panX, panY, zoom } = useEditorStore.getState().viewport;
      if (!box) return;
      held.isDrag ||= Math.hypot(event.clientX - held.x, event.clientY - held.y) >= DRAGS_PX;
      live.current.onMove({ x: (event.clientX - box.left - panX) / zoom, y: (event.clientY - box.top - panY) / zoom }, held.isDrag);
    };
    const up = (event: PointerEvent) => {
      if (event.pointerId !== held?.pointerId) return;
      const { isDrag } = held;
      held = null;
      live.current.onUp(isDrag);
    };
    const leave = () => { if (!held) live.current.onHover(null, false); };
    // Ahead of the window, whose own Escape would close it: only the press is given up.
    const escape = (event: KeyboardEvent) => {
      if (!held || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    const keepFocus = (event: MouseEvent) => { if (isOnCanvas(event)) event.preventDefault(); };
    const zoomPhoto = (event: WheelEvent) => {
      if (!isOnCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };

    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('mousedown', keepFocus, true);
    window.addEventListener('wheel', zoomPhoto, { capture: true, passive: false });
    globalThis.document.documentElement.addEventListener('pointerleave', leave);
    const stopEscape = addCanvasKeyListener(window, 'keydown', escape, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('mousedown', keepFocus, true);
      window.removeEventListener('wheel', zoomPhoto, true);
      globalThis.document.documentElement.removeEventListener('pointerleave', leave);
      stopEscape();
    };
  }, [surface]);
}
