import { useMemo } from 'react';

import type { Document } from '@/model/Document';
import type { Viewport } from '@/model/EditorValueTypes';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { fitToWindowViewport, hasMeasuredCanvas } from '@/state/slices/viewportSlice';
import { twoUpArrival, useTwoUpStore } from '@/state/twoUpStore';

import { returningTabView } from './hooks/returningTabView';

export interface ArrivingPhotoView {
  readonly document: Document;
  readonly viewport: Viewport;
  readonly viewportFollowsCanvas: boolean;
}

/**
 * The photo on its way and the view it will open in (as `restoreLiveDocumentTab` sets it), so that what tells of the view
 * speaks of the photo in front. Null at rest, and as soon as the editor holds that photo: its live view is then the one to show.
 */
export function useArrivingPhotoView(): ArrivingPhotoView | null {
  const tabId = useDocumentTabsStore((state) => state.arrivingTabId);
  const session = useDocumentTabsStore((state) => (
    state.arrivingTabId === null ? null : state.tabs.find((tab) => tab.id === state.arrivingTabId)?.session ?? null));
  const isOpen = useEditorStore((state) => !session?.document || state.document?.id === session.document.id);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  // Two Up's second photo can still be moved while it is on its way.
  const besideViews = useTwoUpStore((state) => state.views);
  return useMemo(() => {
    const document = session?.document;
    if (isOpen || tabId === null || !session || !document) return null;
    const beside = twoUpArrival(tabId);
    if (beside?.kind === 'view') return { document, viewport: beside.viewport, viewportFollowsCanvas: false };
    if (beside?.kind === 'fit' && hasMeasuredCanvas(canvasSize)) {
      return { document, viewport: fitToWindowViewport({ canvasSize, document }), viewportFollowsCanvas: true };
    }
    return { document, viewport: returningTabView(session), viewportFollowsCanvas: session.viewportFollowsCanvas === true };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `twoUpArrival` reads `besideViews` through the pane.
  }, [besideViews, canvasSize, isOpen, session, tabId]);
}
