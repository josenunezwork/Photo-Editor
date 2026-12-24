import type { Viewport } from '@/model/EditorValueTypes';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { fitToWindowViewport, hasMeasuredCanvas } from '@/state/slices/viewportSlice';

/**
 * Where a tab's photo stands when it comes back. The canvas box may have changed while the tab was away: Projects
 * covers a larger one, and a panel may have opened.
 */
export function returningTabView({ document, viewport, viewportBox, viewportFollowsCanvas }: EditorDocumentSession): Viewport {
  const { canvasSize } = useEditorStore.getState();
  if (!hasMeasuredCanvas(canvasSize)) return viewport;
  if (viewportFollowsCanvas) return fitToWindowViewport({ canvasSize, document });
  if (!viewportBox || !hasMeasuredCanvas(viewportBox)) return viewport;
  return {
    ...viewport,
    panX: viewport.panX + Math.round((canvasSize.width - viewportBox.width) / 2),
    panY: viewport.panY + Math.round((canvasSize.height - viewportBox.height) / 2),
  };
}
