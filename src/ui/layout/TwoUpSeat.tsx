import { Suspense, useEffect } from 'react';

import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { fitViewport } from '@/state/slices/viewportSlice';
import { canShowTwoUp, useTwoUpStore } from '@/state/twoUpStore';

import { retryableSurface } from './LazySurfaceBoundary';

const TwoUpPane = retryableSurface(async () => ({ default: (await import('./TwoUpPane')).TwoUpPane }), 'Two Up', 'inline');
const closeTwoUp = () => useTwoUpStore.getState().setOpen(false);

/**
 * A tab comes back with the view it was left with, and Two Up changes the canvas's width meanwhile. A photo that was
 * fitted then is fitted again; a view a person set is not an exact fit and stays.
 */
export function refitReturnedTab(): void {
  const { canvasSize, document, fitToWindow, viewport, viewportFollowsCanvas } = useEditorStore.getState();
  if (!document || viewportFollowsCanvas) return;
  const width = viewport.panX * 2 + document.width * viewport.zoom;
  const fitted = fitViewport(document, { ...canvasSize, width });
  if (Math.abs(width - canvasSize.width) < 2 || Math.abs(fitted.zoom / viewport.zoom - 1) > 0.005 || Math.abs(fitted.panY - viewport.panY) > 2) return;
  try {
    fitToWindow();
  } catch { /* Automation holds the workspace; Fit is still one key away. */ }
}

/** The place beside the canvas; the pane's code loads the first time it opens. */
export function TwoUpSeat() {
  const open = useTwoUpStore((state) => state.open);
  const possible = useDocumentTabsStore(canShowTwoUp);
  const busy = useDocumentTabsStore((state) => state.busy);
  // Closing the second-to-last document ends Two Up, so opening another later does not bring the pane back unasked.
  useEffect(() => { if (open && !possible && !busy) closeTwoUp(); }, [busy, open, possible]);
  const used = useTwoUpStore((state) => state.used);
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId);
  useEffect(() => { if (used && !busy) refitReturnedTab(); }, [activeTabId, busy, used]);
  return open && possible ? <Suspense fallback={null}><TwoUpPane onLoadClose={closeTwoUp} /></Suspense> : null;
}
