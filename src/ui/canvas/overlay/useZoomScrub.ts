import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react';

import { createOncePerFrame } from '@/lib/platform/oncePerFrame';
import { editorSurfaceKeysSuspended } from '@/lib/shell/keymap';
import { isScrubGesture, scrubMultiplier } from '@/lib/shell/scrubGesture';
import { finishViewportGlide, glideViewportChange } from '@/lib/shell/viewportGlide';
import { clampViewportZoom } from '@/lib/shell/viewportZoom';
import { zoomViewportAtCenter } from '@/lib/shell/viewportZoomNavigation';
import type { Viewport } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { fitToWindowViewport } from '@/state/slices/viewportSlice';

/** Pointer travel that doubles the zoom. */
const PX_PER_DOUBLING = 110;
/** 100% and Fit hold the drag for this much travel to either side, so both are easy to stop on. */
const DETENT_PX = 7;
/** A second press this soon after the one that opened the field is a double-click on the figure, not on typed text. */
const DOUBLE_CLICK_MS = 500;

/** The zoom a drag has reached: the travel's own, or a mark's when it is within the mark's hold. */
function scrubbedZoom(startZoom: number, travel: number, marks: readonly number[]): number {
  const zoom = startZoom * 2 ** (travel / PX_PER_DOUBLING);
  return clampViewportZoom(marks.find((mark) => Math.abs(Math.log2(zoom / mark)) * PX_PER_DOUBLING <= DETENT_PX) ?? zoom);
}

interface Drag {
  readonly pointerId: number;
  readonly startX: number;
  readonly from: Viewport;
  readonly followed: boolean;
  readonly documentId: string;
  readonly marks: readonly number[];
  readonly frames: ReturnType<typeof createOncePerFrame>;
  lastX: number;
  travel: number;
  moved: boolean;
}

/** The zoom figure as a control: drag it sideways to zoom, press it to type, double-click it for Fit. */
export function useZoomScrub(inputRef: RefObject<HTMLInputElement | null>) {
  const dragRef = useRef<Drag | null>(null);
  const openedAtRef = useRef(-Infinity);
  const [scrubbing, setScrubbing] = useState(false);

  useEffect(() => {
    if (!scrubbing) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      const drag = dragRef.current;
      if (event.key !== 'Escape' || !drag || editorSurfaceKeysSuspended()) return;
      event.preventDefault();
      event.stopPropagation();
      drag.frames.drop();
      dragRef.current = null;
      setScrubbing(false);
      const { document, fitToWindow, setViewport } = useEditorStore.getState();
      if (document?.id !== drag.documentId) return;
      if (drag.followed) fitToWindow();
      else setViewport(drag.from);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [scrubbing]);

  const end = (event: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.frames.flush();
    dragRef.current = null;
    setScrubbing(false);
    if (drag.moved || cancelled) return;
    openedAtRef.current = performance.now();
    inputRef.current?.focus();
  };

  return {
    scrubbing,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        const input = inputRef.current;
        // An open field is text: the press places the caret there.
        if (event.button !== 0 || !event.isPrimary || !input || input.ownerDocument.activeElement === input) return;
        finishViewportGlide();
        const state = useEditorStore.getState();
        if (!state.document) return;
        dragRef.current = {
          pointerId: event.pointerId, startX: event.clientX, lastX: event.clientX, travel: 0, moved: false,
          from: state.viewport, followed: state.viewportFollowsCanvas, documentId: state.document.id,
          marks: [1, fitToWindowViewport(state).zoom], frames: createOncePerFrame(),
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      // Focus waits for the release: only then is it known to be a press and not a drag.
      onMouseDown: (event: MouseEvent<HTMLElement>) => { if (dragRef.current) event.preventDefault(); },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if (!drag.moved) {
          if (!isScrubGesture(event.clientX - drag.startX, 0)) return;
          drag.moved = true;
          drag.lastX = event.clientX;
          setScrubbing(true);
          return;
        }
        // Travel is summed, not measured from the press: Shift or Alt taken up midway must not make the zoom leap.
        drag.travel += (event.clientX - drag.lastX) * scrubMultiplier({ alt: event.altKey, shift: event.shiftKey });
        drag.lastX = event.clientX;
        const { travel } = drag;
        drag.frames.run(() => {
          if (useEditorStore.getState().document?.id === drag.documentId) {
            zoomViewportAtCenter(useEditorStore.getState, scrubbedZoom(drag.from.zoom, travel, drag.marks));
          }
        });
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => end(event, false),
      onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, true),
      onLostPointerCapture: (event: PointerEvent<HTMLElement>) => end(event, true),
      onDoubleClick: () => {
        if (performance.now() - openedAtRef.current > DOUBLE_CLICK_MS) return;
        inputRef.current?.blur();
        glideViewportChange(useEditorStore.getState, () => useEditorStore.getState().fitToWindow());
      },
    },
  };
}
