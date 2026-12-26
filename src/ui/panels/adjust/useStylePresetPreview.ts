import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent } from 'react';

import { canvasDraftPresent, holdPassingPreview } from '@/lib/shell/canvasDraftPresence';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { StylePresetPreviewFrame } from './stylePresetPreviewFrame';
import { useScrollRestPointer } from '@/ui/primitives/useScrollRestPointer';

/** The first rest matches the Looks grid; once one shows, its neighbours follow almost at once. */
const FIRST_REST_MS = 120;
const NEXT_REST_MS = 40;
/** Long enough to glide across the gap between two tiles without the photo flashing back. */
const LEAVE_MS = 120;
/** The canvas publishes the end of a preview after its next render. */
const RELEASE_MS = 100;
const NO_WORDS = { announceCleared: '', announceShown: '', previewAtViewport: true, visualLabel: '' } as const;

interface Shown { presetId: string; leaseToken: string | null; frame: StylePresetPreviewFrame }
interface Watch { presetId: string; tile: HTMLElement; point: { x: number; y: number } | null }

/**
 * Shows a style preset on the photo while the pointer rests on its tile or the keyboard is on it, through the canvas's
 * one transient preview. It writes nothing; leaving, Escape, a hidden tile, another window or any edit puts the photo back.
 */
export function useStylePresetPreview<Preset extends { id: string }>(draw: (preset: Preset) => StylePresetPreviewFrame | null,
  /** Shows a choice on the text being typed, which has no layer to draw a frame of; null puts the draft back. */
  onDraft?: (preset: Preset | null) => void) {
  const actions = useOptionalCanvasActions();
  const latest = useRef({ actions, draw, onDraft });
  latest.current = { actions, draw, onDraft };
  const onDraftShown = useRef(false);
  const [ownerToken] = useState(() => createId('style-preset-preview'));
  const [watching, setWatching] = useState(false);
  const shown = useRef<Shown | null>(null);
  const watch = useRef<Watch | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const release = useRef<number | undefined>(undefined);

  const ended = useCallback((at: number) => {
    window.clearTimeout(release.current);
    release.current = window.setTimeout(() => holdPassingPreview(false), at);
  }, []);

  const putBack = useCallback(() => {
    if (onDraftShown.current) { onDraftShown.current = false; latest.current.onDraft?.(null); }
    const current = shown.current;
    shown.current = null;
    if (!current) return;
    if (current.leaseToken) {
      latest.current.actions?.previewTransientDocument({ kind: 'clear', leaseToken: current.leaseToken, ownerToken });
    }
    current.frame.dispose();
    ended(RELEASE_MS);
  }, [ended, ownerToken]);

  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    watch.current = null;
    setWatching(false);
    putBack();
  }, [putBack]);

  const show = useCallback((preset: Preset) => {
    if (shown.current?.presetId === preset.id) return;
    const canvas = latest.current.actions;
    const state = useEditorStore.getState();
    if (state.document && latest.current.onDraft && canvas?.hasInlineTextDraft?.(state.document.id)) {
      onDraftShown.current = true;
      latest.current.onDraft(preset);
      return;
    }
    // A draft from Ask waits on the photo for its own Keep; a passing pointer must not take its place.
    if (!canvas || !state.document || (!shown.current && canvasDraftPresent()) || state.effectDraft || state.opacityDraft
      || state.automationDocumentIsolationActive || state.automationIsolationQuarantine
      || canvas.hasInlineTextDraft?.(state.document.id)) return putBack();
    const frame = latest.current.draw(preset);
    if (!frame) return putBack();
    const before = shown.current;
    const next: Shown = { frame, leaseToken: null, presetId: preset.id };
    // Set first: the canvas ends the previous lease inside the call below.
    shown.current = next;
    window.clearTimeout(release.current);
    holdPassingPreview(true);
    const result = canvas.previewTransientDocument({
      affectedEffectNodeIds: frame.affectedEffectNodeIds, kind: 'show', ownerToken,
      onCleared: (reason) => {
        if (shown.current !== next) return;
        shown.current = null;
        frame.dispose();
        ended(reason === 'replaced' ? 0 : RELEASE_MS);
      },
      presentation: NO_WORDS, previewDocument: frame.preview, sourceDocument: frame.source,
    });
    if (result.code === 'shown') {
      next.leaseToken = result.leaseToken;
      before?.frame.dispose();
    } else {
      shown.current = before;
      frame.dispose();
      if (before) putBack();
      else ended(0);
    }
  }, [ended, ownerToken, putBack]);

  const rest = useCallback((preset: Preset, tile: HTMLElement, point: Watch['point']) => {
    window.clearTimeout(timer.current);
    watch.current = { point, presetId: preset.id, tile };
    setWatching(true);
    timer.current = window.setTimeout(() => show(preset), point ? (shown.current ? NEXT_REST_MS : FIRST_REST_MS) : 0);
  }, [show]);

  const leave = useCallback((presetId: string) => {
    if (watch.current?.presetId !== presetId) return;
    window.clearTimeout(timer.current);
    watch.current = null;
    timer.current = window.setTimeout(stop, LEAVE_MS);
  }, [stop]);

  useEffect(() => {
    if (!watching) return;
    let frame = 0;
    // A tile that scrolls away, or whose panel is hidden, sends no leave event.
    const check = () => {
      const current = watch.current;
      if (current) {
        const box = current.tile.getBoundingClientRect();
        const { point } = current;
        const here = current.tile.isConnected && box.width > 0 && (!point
          || (point.x >= box.left - 1 && point.x <= box.right + 1 && point.y >= box.top - 1 && point.y <= box.bottom + 1));
        if (!here) leave(current.presetId);
      }
      frame = window.requestAnimationFrame(check);
    };
    const move = (event: globalThis.PointerEvent) => {
      if (watch.current?.point) watch.current.point = { x: event.clientX, y: event.clientY };
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || (!shown.current && !onDraftShown.current)) return;
      // In a popover the same press closes it, which puts the photo back as well.
      if (watch.current?.tile.closest('[data-gimpshop-focus-layer="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    const hidden = () => { if (window.document.visibilityState === 'hidden') stop(); };
    frame = window.requestAnimationFrame(check);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', stop);
    window.document.addEventListener('visibilitychange', hidden);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', stop);
      window.document.removeEventListener('visibilitychange', hidden);
    };
  }, [leave, stop, watching]);

  const hasPointerMoved = useScrollRestPointer(
    true,
    () => { if (watch.current?.point) stop(); },
    () => watch.current?.tile ?? null,
  );

  useEffect(() => stop, [stop]);

  const handleMovedPointer = (preset: Preset, event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'touch' || event.buttons !== 0) return;
    if (watch.current?.presetId === preset.id) return;
    if (!hasPointerMoved(event.clientX, event.clientY)) return;
    rest(preset, event.currentTarget, { x: event.clientX, y: event.clientY });
  };

  const tileProps = (preset: Preset) => ({
    onBlur: () => leave(preset.id),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(':focus-visible')) rest(preset, event.currentTarget, null);
    },
    onPointerEnter: (event: PointerEvent<HTMLElement>) => handleMovedPointer(preset, event),
    onPointerMove: (event: PointerEvent<HTMLElement>) => handleMovedPointer(preset, event),
    onPointerLeave: () => leave(preset.id),
  });
  return { stop, tileProps };
}
