/**
 * The global keyboard and paste listeners of the canvas gesture surface, as a
 * leaf module (SHAPE2 lane B, ADR 0068 §4.4). It reads nothing but its `ports`
 * argument, so the space-pan latch and the paste route can be reasoned about —
 * and changed — without owning the gesture coordinator.
 */
import { useEffect, useRef } from 'react';

import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { imageImportIntent } from '@/lib/document/imageImportIntent';

import { effectComparisonOwnsEscape } from '@/lib/effect/effectComparison';
import { effectSoloOwnsEscape } from '@/lib/effect/effectSoloPreview';

export interface CanvasKeyboardInteractionPorts {
  readonly isAutomationWorkspaceTarget: (target: EventTarget | null) => boolean;
  readonly isEditableTarget: (target: EventTarget | null) => boolean;
  readonly isCanvasPointerTarget: (target: EventTarget | null) => boolean;
  readonly getViewState: () => Readonly<{
    compareEffectsEnabled: boolean;
    compareEffectsPeek: boolean;
    effectSoloTarget: unknown;
    document: unknown;
    hubOpen: boolean;
    automationDocumentIsolationActive: boolean;
  }>;
  readonly spacePressedRef: { current: boolean };
  readonly setSpacePanning: (active: boolean) => void;
  readonly ownsActiveCanvasDrag?: () => boolean;
  readonly openImage: (file: File, mode: 'open' | 'place') => Promise<void>;
  readonly showError: (error: unknown) => void;
}

const SPACE_CONTROL_SELECTOR = 'button, summary, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"]';
const POINTER_PAN_HANDOFF_SELECTOR = '#editor-tool-rail, [data-editor-menu-bar], [data-canvas-bottom-controls], [data-tool-options-bar], [data-document-tab-strip], #editor-panel-dock';
const FOCUS_NAVIGATION_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

function spaceControl(target: EventTarget | null): Element | null {
  return target instanceof Element ? target.closest(SPACE_CONTROL_SELECTOR) : null;
}

/** Owns the global keyboard/paste part of canvas interaction lifecycle. */
export function useCanvasKeyboardInteraction(ports: CanvasKeyboardInteractionPorts): void {
  const input = useRef({
    pointerTarget: null as EventTarget | null,
    pointerFocusedElement: null as EventTarget | null,
    pointerStartedFocus: false,
  });

  useEffect(() => {
    const focus = input.current;
    const onPointerOver = (event: PointerEvent) => { focus.pointerTarget = event.target; };
    const onPointerOut = (event: PointerEvent) => { focus.pointerTarget = event.relatedTarget; };
    const onPointerDown = (event: PointerEvent) => {
      focus.pointerTarget = event.target;
      focus.pointerStartedFocus = true;
      const activeElement = document.activeElement;
      if (event.target instanceof Node && activeElement?.contains(event.target)) {
        focus.pointerFocusedElement = activeElement;
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      // A pointer pick can also hand focus back to a menu trigger on close.
      focus.pointerFocusedElement = focus.pointerStartedFocus ? event.target : null;
    };
    const latchSpace = (event: KeyboardEvent) => {
      event.preventDefault();
      if (ports.spacePressedRef.current) return;
      ports.spacePressedRef.current = true;
      ports.setSpacePanning(true);
    };
    const releaseSpace = () => {
      if (!ports.spacePressedRef.current) return;
      ports.spacePressedRef.current = false;
      ports.setSpacePanning(false);
    };
    const onKeyDownCapture = (event: KeyboardEvent) => {
      focus.pointerStartedFocus = false;
      if (FOCUS_NAVIGATION_KEYS.has(event.key)) focus.pointerFocusedElement = null;
      if (event.code !== 'Space' || event.defaultPrevented || event.isComposing) return;
      // Local controls such as annotation pins and crop actions own Space in their own handlers.
      if (!spaceControl(event.target)?.closest(POINTER_PAN_HANDOFF_SELECTOR)
        || ports.isEditableTarget(event.target) || ports.isAutomationWorkspaceTarget(event.target)) return;
      const state = ports.getViewState();
      if (state.hubOpen) return;
      if (!ports.spacePressedRef.current) {
        if (event.repeat) return;
        const pointerAimsAtCanvas = focus.pointerFocusedElement === event.target
          && ports.isCanvasPointerTarget(focus.pointerTarget);
        if (!pointerAimsAtCanvas && !ports.ownsActiveCanvasDrag?.()) return;
        if (!state.document || state.automationDocumentIsolationActive) return;
      }
      // The tool rail stops Space at the control. Claim it before the control can activate.
      latchSpace(event);
      event.stopPropagation();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || ports.isAutomationWorkspaceTarget(event.target)) return;
      const state = ports.getViewState();
      // Behind the Hub the canvas cannot pan, and claiming Space would stop the Hub scrolling.
      if (
        state.hubOpen
        || effectSoloOwnsEscape(event.key, state.effectSoloTarget as never)
        || effectComparisonOwnsEscape(event.key, state.compareEffectsEnabled, state.compareEffectsPeek)
        || ports.isEditableTarget(event.target)
      ) return;
      if (event.code === 'Space') {
        // Unhandled Space can still reposition the origin of an active marquee drag.
        if (spaceControl(event.target) && !ports.ownsActiveCanvasDrag?.()) return;
        latchSpace(event);
      }
    };
    const onKeyUpCapture = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !ports.spacePressedRef.current) return;
      releaseSpace();
      if (!ports.getViewState().hubOpen && spaceControl(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onWindowBlur = () => {
      focus.pointerStartedFocus = false;
      releaseSpace();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') onWindowBlur();
    };
    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || ports.isAutomationWorkspaceTarget(event.target)
        || ports.isEditableTarget(event.target)) return;
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const file = Array.from(clipboard.files).find((candidate) => candidate.type.startsWith('image/'))
        ?? Array.from(clipboard.items)
          .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
          .map((item) => item.getAsFile())
          .find((candidate): candidate is File => candidate !== null);
      if (!file) return;
      event.preventDefault();
      const pastedFile = new File([file], PASTED_IMAGE_NAME + (file.name.match(/\.[a-z0-9]+$/i)?.[0] ?? '.png'), { type: file.type, lastModified: file.lastModified });
      ports.openImage(pastedFile, imageImportIntent(ports.getViewState())).catch(ports.showError);
    };
    window.addEventListener('pointerover', onPointerOver, true);
    window.addEventListener('pointerout', onPointerOut, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('keydown', onKeyDownCapture, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUpCapture, true);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('pointerover', onPointerOver, true);
      window.removeEventListener('pointerout', onPointerOut, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('keydown', onKeyDownCapture, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUpCapture, true);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('paste', onPaste);
    };
  }, [ports]);
}
