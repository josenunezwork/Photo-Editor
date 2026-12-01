/**
 * The global keyboard and paste listeners of the canvas gesture surface, as a
 * leaf module (SHAPE2 lane B, ADR 0068 §4.4). It reads nothing but its `ports`
 * argument, so the space-pan latch and the paste route can be reasoned about —
 * and changed — without owning the gesture coordinator.
 */
import { useEffect } from 'react';

import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { imageImportIntent } from '@/lib/document/imageImportIntent';

import { effectComparisonOwnsEscape } from '@/lib/effect/effectComparison';
import { effectSoloOwnsEscape } from '@/lib/effect/effectSoloPreview';

export interface CanvasKeyboardInteractionPorts {
  readonly isAutomationWorkspaceTarget: (target: EventTarget | null) => boolean;
  readonly isEditableTarget: (target: EventTarget | null) => boolean;
  readonly getViewState: () => Readonly<{
    compareEffectsEnabled: boolean;
    compareEffectsPeek: boolean;
    effectSoloTarget: unknown;
    document: unknown;
    hubOpen: boolean;
  }>;
  readonly spacePressedRef: { current: boolean };
  readonly setSpacePanning: (active: boolean) => void;
  readonly ownsActiveCanvasDrag?: () => boolean;
  readonly openImage: (file: File, mode: 'open' | 'place') => Promise<void>;
  readonly showError: (error: unknown) => void;
}

/** Owns the global keyboard/paste part of canvas interaction lifecycle. */
export function useCanvasKeyboardInteraction(ports: CanvasKeyboardInteractionPorts): void {
  useEffect(() => {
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
        // Native activation must reach keyup before the browser dispatches its click,
        // unless an active marquee drag owns Space to reposition its selection origin.
        if (!ports.ownsActiveCanvasDrag?.() && event.target instanceof Element
          && event.target.closest('button, summary, [role="button"]')) return;
        ports.spacePressedRef.current = true;
        ports.setSpacePanning(true);
        event.preventDefault();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        ports.spacePressedRef.current = false;
        ports.setSpacePanning(false);
      }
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
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('paste', onPaste);
    };
  }, [ports]);
}
