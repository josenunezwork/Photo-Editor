import { useEffect } from 'react';

import { historyThumbnailKey } from '@/lib/history/historyVisuals';
import { currentHistoryIndex } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

/**
 * Takes the picture of a photo as it was opened, for History's first row. A picture can only be taken of what is on the
 * canvas now, and the History panel may first open many steps later, so this lives in the dock and not in the panel.
 */
export function useStartingPointPicture(): void {
  const captureHistoryThumbnail = useOptionalCanvasActions()?.captureHistoryThumbnail;
  const cache = useEditorStore((state) => state.historyThumbnailCache);
  const untouchedId = useEditorStore((state) => (!state.hubOpen && state.history.undoStack.length === 0 ? state.document?.id ?? null : null));
  useEffect(() => {
    if (untouchedId === null || !captureHistoryThumbnail) return;
    const entryIndex = currentHistoryIndex(useEditorStore.getState().history);
    const key = historyThumbnailKey(untouchedId, null, entryIndex);
    cache.allowRetry(key);
    cache.schedule(key, (signal) => captureHistoryThumbnail({ entryIndex, signal }));
  }, [cache, captureHistoryThumbnail, untouchedId]);
}
