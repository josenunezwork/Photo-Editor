import { useEffect, type MutableRefObject, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { APPEARANCE_RESOLVED_EVENT, canvasBackdropRgb, canvasCheckerGreys } from '@/lib/platform/appearance';
import { useEditorStore, type EditorState } from '@/state/editorStore';

export function setCanvasGround(compositor: Compositor, theme: EditorState['appearance']['theme']): void {
  compositor.setBackdrop(canvasBackdropRgb(theme), canvasCheckerGreys(theme));
}

export function useCanvasBackdropTheme(
  compositorRef: RefObject<Compositor | null>,
  dirtyRef: MutableRefObject<boolean>,
  themeMode: EditorState['appearance']['theme'],
): void {
  // Keep the GPU viewport backdrop in sync with the active theme, and force a
  // redraw so the change shows immediately (even with no document open).
  useEffect(() => {
    const compositor = compositorRef.current;

    if (compositor) {
      setCanvasGround(compositor, themeMode);
      dirtyRef.current = true;
    }
  }, [compositorRef, dirtyRef, themeMode]);

  useEffect(() => {
    const handleResolvedTheme = () => {
      const compositor = compositorRef.current;

      if (compositor) {
        setCanvasGround(compositor, useEditorStore.getState().appearance.theme);
        dirtyRef.current = true;
      }
    };

    window.addEventListener(APPEARANCE_RESOLVED_EVENT, handleResolvedTheme);
    return () => window.removeEventListener(APPEARANCE_RESOLVED_EVENT, handleResolvedTheme);
  }, [compositorRef, dirtyRef]);
}
