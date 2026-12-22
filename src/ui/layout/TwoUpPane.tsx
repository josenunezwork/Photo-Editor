import { ChevronDown, Link2, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type PointerEvent, type RefObject,
} from 'react';
import { useShallow } from 'zustand/react/shallow';

import { shortenName } from '@/lib/shell/copyFormat';
import { formatZoomPercent, nextZoomPercent, VIEWPORT_ZOOM_MAX, VIEWPORT_ZOOM_MIN, type ZoomStepDirection } from '@/lib/shell/viewportZoom';
import type { Viewport } from '@/model/EditorValueTypes';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { TWO_UP_DEFAULT_SHARE, TWO_UP_WIDTH_VARIABLE, twoUpTabId, useTwoUpStore, type TwoUpView } from '@/state/twoUpStore';
import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { nextWheelRun, panWithinReach, wheelStep, type WheelRun } from '@/ui/canvas/hooks/canvasNavigation';
import { useNativeWheelRef } from '@/ui/hooks/useNativeWheelRef';
import { BUTTON_GHOST, BUTTON_ICON, BUTTON_ICON_TOGGLE, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { Dropdown } from '@/ui/primitives/Dropdown';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { TWO_UP_COPY as COPY } from './twoUpCopy';
import { fitView, viewFromViewport, viewportFromView, zoomViewportAt, type BoxSize } from './twoUpView';

const PANE_MIN_PX = 280;
/** Room for the canvas's own bottom row: the Jobs capsule beside its zoom bar. */
const CANVAS_MIN_PX = 384;
const SPLITTER_PX = 4;
/** `min-width` wins over `max-width`, so on a stage too narrow for both the pane keeps two fifths. */
const PANE_LIMITS = {
  minWidth: `min(${PANE_MIN_PX.toString()}px, 40%)`,
  maxWidth: `calc(100% - ${(CANVAS_MIN_PX + SPLITTER_PX).toString()}px)`,
} as const;
const KEY_STEP_PX = 16;
const KEY_PAN_PX = 40;

/**
 * Another open tab's parked preview, beside the canvas and never part of it: a sibling of `#canvas-workspace` with no
 * tools, no compositor and no document of its own. Switching goes through the ordinary tab switch, after which the pane
 * shows the tab just left.
 */
export function TwoUpPane() {
  const paneRef = useRef<HTMLElement | null>(null);
  const share = useTwoUpStore((state) => state.share);
  const chosen = useTwoUpStore((state) => state.tabId);
  const tabId = useDocumentTabsStore((state) => twoUpTabId(state, chosen));

  useEffect(() => useDocumentTabsStore.subscribe((state, before) => {
    if (state.activeTabId === before.activeTabId) return;
    const shown = twoUpTabId(before, useTwoUpStore.getState().tabId);
    if (shown !== null && state.activeTabId === shown && before.activeTabId !== null) useTwoUpStore.getState().show(before.activeTabId);
  }), []);

  const shown = tabId !== null;
  // Published like the view bar's width: chrome laid out from the window's edge (Jobs, the suggestion bar) steps over the pane.
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!shown || !pane) return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty(TWO_UP_WIDTH_VARIABLE, `${(pane.offsetWidth + SPLITTER_PX).toString()}px`);
    publish();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
    observer?.observe(pane);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(TWO_UP_WIDTH_VARIABLE);
    };
  }, [shown, tabId]);

  if (tabId === null) return null;
  return (
    <>
      <TwoUpSplitter paneRef={paneRef} />
      <TwoUpDocument key={tabId} paneRef={paneRef} share={share} tabId={tabId} />
    </>
  );
}

function TwoUpDocument({ paneRef, share, tabId }: { paneRef: MutableRefObject<HTMLElement | null>; share: number; tabId: string }) {
  const { title, preview, width, height } = useDocumentTabsStore(useShallow((state) => {
    const tab = state.tabs.find((candidate) => candidate.id === tabId);
    const document = tab?.session?.document;
    return { title: tab?.displayTitle ?? tab?.title ?? '', preview: tab?.preview, width: document?.width ?? 0, height: document?.height ?? 0 };
  }));
  return (
    <section aria-label={COPY.pane(title)} className="flex min-h-0 shrink-0 flex-col bg-canvas" data-two-up-pane="true" ref={(node) => { paneRef.current = node; }}
      style={{ width: `${(share * 100).toString()}%`, ...PANE_LIMITS }}>
      <TwoUpHeader tabId={tabId} title={title} />
      {preview && width > 0 && height > 0
        ? <TwoUpStage height={height} preview={preview} tabId={tabId} title={title} width={width} />
        : (
          <div className="grid min-h-0 flex-1 place-content-center gap-1 px-6 text-center text-[12px]">
            <p className="font-medium text-secondary">{COPY.missing}</p>
            <p className="text-muted">{COPY.missingHint}</p>
          </div>
        )}
    </section>
  );
}

function TwoUpHeader({ tabId, title }: { tabId: string; title: string }) {
  const actions = useCanvasActionsView();
  const busy = useDocumentTabsStore((state) => state.busy);
  // Flat pairs, so a background preview refresh does not re-render the header.
  const choices = useDocumentTabsStore(useShallow((state) => state.tabs
    .filter((tab) => tab.kind === 'document' && tab.id !== state.activeTabId)
    .flatMap((tab) => [tab.id, tab.displayTitle ?? tab.title])));
  const items = useMemo(() => Array.from({ length: choices.length / 2 }, (_, index) => {
    const id = choices[index * 2]!;
    return { label: shortenName(choices[index * 2 + 1]!, 40), checked: id === tabId, onSelect: () => useTwoUpStore.getState().show(id) };
  }), [choices, tabId]);
  const blocked = busy || !actions;
  const switchTab = async (byKeyboard: boolean) => {
    if (blocked) return;
    await actions.switchDocumentTab(tabId);
    // The chrome is inert during a switch, which drops focus; a second press then switches back.
    if (byKeyboard) requestAnimationFrame(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-two-up-switch]')?.focus(); });
  };
  return (
    <header className="flex h-9 shrink-0 items-center gap-1.5 border-b border-hairline bg-panel pl-1.5 pr-1">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {items.length > 1 ? (
          <Dropdown items={items} triggerTooltip={COPY.choose} triggerTooltipSide="bottom" trigger={(
            <button aria-label={`${title}. ${COPY.choose}`} className={`${BUTTON_GHOST.replace('shrink-0', 'min-w-0')} text-primary`} type="button">
              <span className="truncate">{title}</span>
              <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            </button>
          )} />
        ) : <span className="truncate pl-1.5 text-[12px] font-medium text-primary" title={title}>{title}</span>}
        <Tooltip content={COPY.previewTip} side="bottom">
          <span className="shrink-0 text-[11px] text-muted" data-two-up-preview-label="true">{COPY.preview}</span>
        </Tooltip>
      </div>
      <Tooltip content={COPY.switchTip(title)} side="bottom">
        <button aria-disabled={blocked || undefined} aria-label={COPY.switchLabel(title)} className={BUTTON_SECONDARY}
          data-two-up-switch="true" onClick={(event) => void switchTab(event.detail === 0)} type="button">{COPY.switchTo}</button>
      </Tooltip>
      <Tooltip content={COPY.close} side="bottom">
        <button aria-label={COPY.close} className={BUTTON_ICON} onClick={() => useTwoUpStore.getState().setOpen(false)} type="button">
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </Tooltip>
    </header>
  );
}

/** The canvas's own view in center form, or null with nothing measured to read. */
function canvasView(state: ReturnType<typeof useEditorStore.getState>): TwoUpView | null {
  const { canvasSize, document, viewport } = state;
  return document && canvasSize.width > 1 ? viewFromViewport(viewport, document, canvasSize) : null;
}

function moveCanvas(view: TwoUpView): void {
  const { canvasSize, document, setViewport } = useEditorStore.getState();
  if (!document) return;
  try {
    setViewport(viewportFromView(view, document, canvasSize));
  } catch { /* Automation holds the workspace: the canvas keeps its view and the synced pane stays with it. */ }
}

function TwoUpStage({ tabId, title, preview, width, height }: { tabId: string; title: string; preview: string; width: number; height: number }) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<BoxSize | null>(null);
  const [dragging, setDragging] = useState(false);
  const wheelRun = useRef<WheelRun | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; start: Viewport } | null>(null);
  const photo = useMemo(() => ({ width, height }), [height, width]);
  const synced = useTwoUpStore((state) => state.synced);
  const own = useTwoUpStore((state) => state.views[tabId]);
  const linked = useEditorStore(useShallow((state) => (synced ? canvasView(state) : null)));

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => setBox((current) => (current?.width === stage.clientWidth && current.height === stage.clientHeight
      ? current : { width: stage.clientWidth, height: stage.clientHeight }));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const measured = box !== null && box.width > 0 && box.height > 0;
  const viewport = measured ? viewportFromView(linked ?? own ?? fitView(photo, box), photo, box) : null;

  const apply = (view: TwoUpView) => {
    if (linked) moveCanvas(view);
    else useTwoUpStore.getState().setView(tabId, view);
  };
  const panTo = (from: Viewport, panX: number, panY: number) => {
    if (box) apply(viewFromViewport({ ...from, ...panWithinReach(from, { panX, panY }, photo, { ...box, dpr: 1 }) }, photo, box));
  };
  const zoomTo = (zoom: number) => {
    if (viewport && box) apply(viewFromViewport(zoomViewportAt(viewport, zoom / viewport.zoom, { x: box.width / 2, y: box.height / 2 }), photo, box));
  };
  const step = (direction: ZoomStepDirection) => { if (viewport) zoomTo(nextZoomPercent(viewport.zoom, direction) / 100); };
  const fit = () => {
    if (linked) useEditorStore.getState().fitToWindow();
    else useTwoUpStore.getState().setView(tabId, null);
  };
  const setSynced = (next: boolean) => {
    // Unlinking leaves the pane where it is instead of jumping back to an older view.
    if (!next && linked) useTwoUpStore.getState().setView(tabId, linked);
    useTwoUpStore.getState().setSynced(next);
  };

  const bindWheel = useNativeWheelRef((event) => {
    event.preventDefault();
    const bounds = stageRef.current?.getBoundingClientRect();
    if (!viewport || !box || !bounds) return;
    wheelRun.current = nextWheelRun(event, wheelRun.current);
    const asked = wheelStep(event, wheelRun.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top }, box);
    if (asked?.kind === 'pan') panTo(viewport, viewport.panX + asked.dx, viewport.panY + asked.dy);
    else if (asked) apply(viewFromViewport(zoomViewportAt(viewport, asked.factor, asked), photo, box));
  });

  const bindStage = useCallback((node: HTMLDivElement | null) => {
    stageRef.current = node;
    bindWheel(node);
  }, [bindWheel]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!viewport || drag.current || (event.button !== 0 && event.button !== 1)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: viewport };
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (held?.pointerId === event.pointerId) panTo(held.start, held.start.panX + event.clientX - held.x, held.start.panY + event.clientY - held.y);
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!viewport || event.altKey || event.ctrlKey || event.metaKey) return;
    const reach = event.shiftKey ? KEY_PAN_PX * 5 : KEY_PAN_PX;
    switch (event.key) {
      case 'ArrowLeft': panTo(viewport, viewport.panX + reach, viewport.panY); break;
      case 'ArrowRight': panTo(viewport, viewport.panX - reach, viewport.panY); break;
      case 'ArrowUp': panTo(viewport, viewport.panX, viewport.panY + reach); break;
      case 'ArrowDown': panTo(viewport, viewport.panX, viewport.panY - reach); break;
      default: return;
    }
    // Handled here, or the canvas would nudge the active layer with the same key.
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden">
      <div aria-label={COPY.pane(title)} className={`focus-ring-overlay absolute inset-0 touch-none overflow-hidden outline-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        data-two-up-stage="true" onKeyDown={onKeyDown} onLostPointerCapture={endDrag} onPointerCancel={endDrag}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag}
        ref={bindStage} role="group" tabIndex={0}>
        {viewport ? (
          <img alt="" className="checkerboard pointer-events-none absolute left-0 top-0 max-w-none select-none" draggable={false} src={preview}
            style={{ width: width * viewport.zoom, height: height * viewport.zoom, transform: `translate(${viewport.panX.toString()}px, ${viewport.panY.toString()}px)` }} />
        ) : null}
      </div>
      {viewport ? <TwoUpZoomBar onFit={fit} onStep={step} onSync={setSynced} onZoom={zoomTo} synced={synced} zoom={viewport.zoom} /> : null}
    </div>
  );
}

function TwoUpZoomBar({ onFit, onStep, onSync, onZoom, synced, zoom }: {
  onFit: () => void; onStep: (direction: ZoomStepDirection) => void; onSync: (synced: boolean) => void; onZoom: (zoom: number) => void; synced: boolean; zoom: number;
}) {
  const text = `${BUTTON_GHOST.replace('px-3', 'px-2')} numeric`;
  const atMin = zoom <= VIEWPORT_ZOOM_MIN;
  const atMax = zoom >= VIEWPORT_ZOOM_MAX;
  return (
    <div className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 rounded-floating floating-material p-1 shadow-floating ring-1 ring-inset ring-border" data-two-up-zoom="true">
      <Tooltip content={COPY.zoomOut} side="top">
        <button aria-disabled={atMin || undefined} aria-label={COPY.zoomOut} className={BUTTON_ICON} onClick={() => { if (!atMin) onStep('out'); }} type="button"><ZoomOut aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </Tooltip>
      <span className="numeric min-w-10 text-center text-[12px] font-medium text-primary">{formatZoomPercent(zoom)}%</span>
      <Tooltip content={COPY.zoomIn} side="top">
        <button aria-disabled={atMax || undefined} aria-label={COPY.zoomIn} className={BUTTON_ICON} onClick={() => { if (!atMax) onStep('in'); }} type="button"><ZoomIn aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </Tooltip>
      <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      <button aria-label={COPY.fitLabel} className={text} onClick={onFit} type="button">{COPY.fit}</button>
      <button aria-label={COPY.actualSizeLabel} className={text} onClick={() => onZoom(1)} type="button">100%</button>
      <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      <Tooltip content={COPY.sync} side="top">
        <button aria-label={COPY.sync} aria-pressed={synced} className={BUTTON_ICON_TOGGLE} onClick={() => onSync(!synced)} type="button"><Link2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </Tooltip>
    </div>
  );
}

function TwoUpSplitter({ paneRef }: { paneRef: RefObject<HTMLElement> }) {
  const share = useTwoUpStore((state) => state.share);
  const drag = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const stageWidth = () => paneRef.current?.parentElement?.clientWidth ?? 0;
  const paneWidth = () => paneRef.current?.getBoundingClientRect().width ?? 0;
  const resize = (width: number) => {
    const stage = stageWidth();
    if (stage <= 0) return;
    const least = Math.min(PANE_MIN_PX, stage * 0.4);
    useTwoUpStore.getState().setShare(Math.max(least, Math.min(stage - CANVAS_MIN_PX - SPLITTER_PX, width)) / stage);
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  };
  return (
    <Tooltip content={COPY.resize} side="left">
      <div
        aria-label={COPY.resizeLabel}
        aria-orientation="vertical"
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={Math.round(share * 100)}
        className="group focus-ring graphite-dock-divider relative grid w-1 shrink-0 cursor-col-resize touch-none place-items-center border-x border-strong bg-panel-raised transition-colors duration-150 ease-pro hover:bg-accent-muted focus:bg-accent-muted"
        // As on the dock's handle: keys it does not use must not reach the canvas and nudge a layer.
        data-automation-workspace-host="true"
        onDoubleClick={() => useTwoUpStore.getState().setShare(TWO_UP_DEFAULT_SHARE)}
        onKeyDown={(event) => {
          const direction = event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0;
          if (direction === 0) return;
          event.preventDefault();
          resize(paneWidth() + direction * (event.shiftKey ? KEY_STEP_PX * 4 : KEY_STEP_PX));
        }}
        onLostPointerCapture={end}
        onPointerCancel={end}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointerId: event.pointerId, x: event.clientX, width: paneWidth() };
          event.preventDefault();
        }}
        onPointerMove={(event) => {
          if (drag.current?.pointerId === event.pointerId) resize(drag.current.width + drag.current.x - event.clientX);
        }}
        onPointerUp={end}
        role="separator"
        tabIndex={0}
      >
        <span aria-hidden="true" className="pointer-events-none h-8 w-0.5 rounded-full bg-border transition-colors duration-150 ease-pro group-hover:bg-accent group-focus:bg-accent" />
      </div>
    </Tooltip>
  );
}
