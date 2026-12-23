import { X } from 'lucide-react';
import { Suspense, useEffect, useLayoutEffect, useRef } from 'react';

import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { fitViewport } from '@/state/slices/viewportSlice';
import { canShowTwoUp, useTwoUpStore } from '@/state/twoUpStore';

import { BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { WaitLine } from '@/ui/primitives/Waiting';

import { retryableSurface } from './LazySurfaceBoundary';
import { publishTwoUpWidth, TWO_UP_SPLITTER_PX, twoUpPaneStyle } from './twoUpSeatLayout';
import { TWO_UP_SEAT_COPY as COPY } from './twoUpSeatCopy';

// `stage`: a failed load floats over the canvas in a notice of its own width, so the canvas keeps the whole stage.
const TwoUpPane = retryableSurface(async () => ({ default: (await import('./TwoUpPane')).TwoUpPane }), COPY.name, 'stage');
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

/** Focus on the waiting pane goes on to what replaces it: the pane's Close, or the notice when the load failed. */
function passFocusOn(): void {
  queueMicrotask(() => document.querySelector<HTMLElement>('[data-two-up-close], [data-surface-seat="stage"] button')?.focus());
}

/** Holds the pane's place at the pane's own width while its code loads, so the canvas moves once and the wait is in view. */
function TwoUpOpening() {
  const ref = useRef<HTMLElement | null>(null);
  const share = useTwoUpStore((state) => state.share);
  useLayoutEffect(() => {
    const { setOpening } = useTwoUpStore.getState();
    setOpening(true);
    const pane = ref.current;
    const unpublish = pane ? publishTwoUpWidth(pane) : undefined;
    return () => {
      setOpening(false);
      unpublish?.();
      if (pane?.contains(document.activeElement)) passFocusOn();
    };
  }, []);
  return (
    <>
      <div aria-hidden="true" className="shrink-0 bg-panel" style={{ width: TWO_UP_SPLITTER_PX }} />
      <section aria-label={COPY.name} className="flex min-h-0 shrink-0 flex-col bg-canvas" data-two-up-opening="true" ref={ref} style={twoUpPaneStyle(share)}>
        <header className="flex h-9 shrink-0 items-center border-b border-hairline bg-panel pl-3 pr-1">
          <span className="wait-quiet min-w-0 flex-1 truncate text-[12px] text-secondary">{COPY.opening}</span>
          <button aria-label={COPY.close} className={BUTTON_ICON} onClick={closeTwoUp} title={COPY.close} type="button"><X aria-hidden="true" className="h-4 w-4" /></button>
        </header>
        {/* On a panel strip: the canvas behind the pane stays dark in the light theme. */}
        <WaitLine className="border-b border-hairline bg-panel px-3 py-2" long={COPY.openingLong} status={COPY.opening} />
      </section>
    </>
  );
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
  return open && possible ? <Suspense fallback={<TwoUpOpening />}><TwoUpPane onLoadClose={closeTwoUp} /></Suspense> : null;
}
