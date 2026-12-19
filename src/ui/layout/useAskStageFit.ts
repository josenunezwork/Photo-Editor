import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useEditorStore } from '@/state/editorStore';

/** Ask changes the stage once; document edits and dock choices never reclaim a person's framing. */
export function useAskStageFit(open: boolean, stage: RefObject<HTMLElement | null>) {
  const entered = useRef(false);
  useLayoutEffect(() => {
    if (!open && !entered.current) return;
    entered.current = true;
    const frame = requestAnimationFrame(() => {
      const canvas = stage.current?.querySelector('#canvas-workspace')?.getBoundingClientRect();
      const state = useEditorStore.getState();
      if (!canvas?.width || !canvas.height || !state.document || state.automationDocumentIsolationActive
        || state.automationIsolationQuarantine || state.studioPublicationTransitionQuarantine) return;
      const shouldRefit = state.viewportFollowsCanvas || state.pendingInitialFit;
      state.setCanvasSize({ ...state.canvasSize, width: canvas.width, height: canvas.height });
      if (shouldRefit) state.fitToWindow();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, stage]);
}
