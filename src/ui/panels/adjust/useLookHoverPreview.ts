import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { OpPreset } from '@/engine/ops/presets';
import { useScrollRestPointer } from '@/ui/primitives/useScrollRestPointer';

const LOOK_PRESET_HOVER_DELAY_MS = 120;
const LOOK_PRESET_NEXT_HOVER_DELAY_MS = 40;
/** Long enough to glide across a gap or tile caption between Looks without flashing the untouched photo. */
const LOOK_PRESET_LEAVE_DELAY_MS = 120;

export interface LookHoverPreviewOptions {
  readonly enabled: boolean;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly getPreviewingId: () => string | null;
  readonly getFocusedId: () => string | null;
  readonly getFocusedPreset: () => OpPreset | null;
  readonly onStartPreview: (preset: OpPreset) => boolean;
  readonly onStopPreview: (presetId?: string) => boolean;
  readonly onClearSuppressFocus: () => void;
}

/**
 * Manages pointer hover timing, gap-crossing leave grace, layout-shift hover watching,
 * and scroll-rest cancellation for the Looks grid. Keyboard-focused previews are preserved
 * across scroll events that do not end an active pointer hover.
 */
export function useLookHoverPreview({
  enabled,
  containerRef,
  getPreviewingId,
  getFocusedId,
  getFocusedPreset,
  onStartPreview,
  onStopPreview,
  onClearSuppressFocus,
}: LookHoverPreviewOptions) {
  const hoveredIdRef = useRef<string | null>(null);
  const pendingIdRef = useRef<string | null>(null);
  const pendingPresetRef = useRef<OpPreset | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const hoverWatchRef = useRef<{ frame: number; x: number; y: number; move: (event: { clientX: number; clientY: number }) => void } | null>(null);

  const callbacksRef = useRef({ getPreviewingId, getFocusedId, getFocusedPreset, onStartPreview, onStopPreview, onClearSuppressFocus });
  callbacksRef.current = { getPreviewingId, getFocusedId, getFocusedPreset, onStartPreview, onStopPreview, onClearSuppressFocus };

  const cancelLeave = useCallback(() => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const cancelPending = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    pendingIdRef.current = null;
    pendingPresetRef.current = null;
  }, []);

  const stopHoverWatch = useCallback(() => {
    const watch = hoverWatchRef.current;
    if (!watch) return;
    window.cancelAnimationFrame(watch.frame);
    window.removeEventListener('pointermove', watch.move, true);
    hoverWatchRef.current = null;
  }, []);

  useEffect(() => () => {
    cancelLeave();
    cancelPending();
    stopHoverWatch();
  }, [cancelLeave, cancelPending, stopHoverWatch]);

  const schedulePreview = useCallback((preset: OpPreset) => {
    cancelLeave();
    cancelPending();
    pendingIdRef.current = preset.id;
    pendingPresetRef.current = preset;
    const delay = callbacksRef.current.getPreviewingId() !== null
      ? LOOK_PRESET_NEXT_HOVER_DELAY_MS
      : LOOK_PRESET_HOVER_DELAY_MS;
    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null;
      if (hoveredIdRef.current === preset.id) {
        callbacksRef.current.onStartPreview(preset);
      } else {
        pendingIdRef.current = null;
        pendingPresetRef.current = null;
      }
    }, delay);
  }, [cancelLeave, cancelPending]);

  const endHover = useCallback((presetId: string) => {
    stopHoverWatch();
    callbacksRef.current.onClearSuppressFocus();

    if (hoveredIdRef.current === presetId) {
      hoveredIdRef.current = null;
    }

    if (callbacksRef.current.getFocusedId() !== presetId) {
      if (pendingIdRef.current === presetId) {
        cancelPending();
      }
      if (callbacksRef.current.getPreviewingId() === presetId) {
        cancelLeave();
        leaveTimerRef.current = window.setTimeout(() => {
          leaveTimerRef.current = null;
          if (hoveredIdRef.current !== null
            || callbacksRef.current.getFocusedId() === presetId
            || callbacksRef.current.getPreviewingId() !== presetId) return;
          const focusedPreset = callbacksRef.current.getFocusedPreset();
          callbacksRef.current.onStopPreview(presetId);
          if (focusedPreset && focusedPreset.id !== presetId) {
            callbacksRef.current.onStartPreview(focusedPreset);
          }
        }, LOOK_PRESET_LEAVE_DELAY_MS);
      }
    } else if (pendingIdRef.current === presetId) {
      cancelPending();
    }
  }, [cancelLeave, cancelPending, stopHoverWatch]);

  // A chip the layout moves out from under a still pointer gets no pointerleave, so a hover
  // preview checks each frame that its chip is still under the pointer's last position.
  const watchHover = useCallback((chip: HTMLElement, presetId: string, x: number, y: number) => {
    stopHoverWatch();
    const watch = { frame: 0, x, y, move: (event: { clientX: number; clientY: number }) => { watch.x = event.clientX; watch.y = event.clientY; } };
    const check = () => {
      const box = chip.getBoundingClientRect();
      // The browser hit-tests whole pixels and chips sit on half ones, so an entry can report a point just outside the box.
      if (chip.isConnected && watch.x >= box.left - 1 && watch.x <= box.right + 1 && watch.y >= box.top - 1 && watch.y <= box.bottom + 1) {
        watch.frame = window.requestAnimationFrame(check);
      } else {
        endHover(presetId);
      }
    };
    watch.frame = window.requestAnimationFrame(check);
    window.addEventListener('pointermove', watch.move, true);
    hoverWatchRef.current = watch;
  }, [endHover, stopHoverWatch]);

  const hasPointerMoved = useScrollRestPointer(enabled, () => {
    const hoveredId = hoveredIdRef.current;
    const pendingId = pendingIdRef.current;
    const focusedId = callbacksRef.current.getFocusedId();
    // Never clear a keyboard-focused preview on scroll when no pointer hover is active.
    if (hoveredId === null && (pendingId === null || focusedId !== null)) return;
    hoveredIdRef.current = null;
    stopHoverWatch();
    cancelPending();
    cancelLeave();
    if (focusedId !== null) {
      const focusedPreset = callbacksRef.current.getFocusedPreset();
      if (focusedPreset && callbacksRef.current.getPreviewingId() !== focusedId) {
        callbacksRef.current.onStartPreview(focusedPreset);
      }
      return;
    }
    callbacksRef.current.onStopPreview();
  }, containerRef);

  return {
    hoveredIdRef,
    pendingIdRef,
    pendingPresetRef,
    cancelLeave,
    cancelPending,
    stopHoverWatch,
    schedulePreview,
    endHover,
    watchHover,
    hasPointerMoved,
  };
}
