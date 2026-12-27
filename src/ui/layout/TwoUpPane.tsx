import { ChevronDown, Link2, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent,
} from 'react';
import { useShallow } from 'zustand/react/shallow';

import { shortenName } from '@/lib/shell/copyFormat';
import { formatZoomPercent, nextZoomPercent, VIEWPORT_ZOOM_MAX, VIEWPORT_ZOOM_MIN, type ZoomStepDirection } from '@/lib/shell/viewportZoom';
import type { Viewport } from '@/model/EditorValueTypes';
import { tabInFront, useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { fitToWindowViewport } from '@/state/slices/viewportSlice';
import { provideTwoUpArrival, TWO_UP_DEFAULT_SHARE, twoUpTabId, useTwoUpStore, type TwoUpView } from '@/state/twoUpStore';
import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { nextWheelRun, panWithinReach, wheelStep, type WheelRun } from '@/ui/canvas/hooks/canvasNavigation';
import { canvasCheckerAt } from '@/ui/canvas/overlay/canvasChecker';
import { useNativeWheelRef } from '@/ui/hooks/useNativeWheelRef';
import { BUTTON_GHOST, BUTTON_ICON, BUTTON_ICON_TOGGLE } from '@/ui/primitives/buttonStyles';
import { Dropdown } from '@/ui/primitives/Dropdown';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { TWO_UP_COPY as COPY } from './twoUpCopy';
import { publishTwoUpWidth, TWO_UP_HALF_MIN_PX, TWO_UP_SPLITTER_PX, twoUpColumn } from './twoUpSeatLayout';
import { TwoUpSharpPhoto } from './TwoUpSharpPhoto';
import { viewFromViewport, viewportFromView, zoomViewportAt, type BoxSize } from './twoUpView';

const KEY_STEP_PX = 16;
const KEY_PAN_PX = 40;
/** A press that travels no further is a click, which changes sides; further, it pans. */
const CLICK_REACH_PX = 4;
/** The second press of a double-click lands on the canvas that has just come over, where a brush would paint. */
const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_REACH_PX = 8;

/**
 * Two photos side by side. Only one can be edited at a time: the canvas lies over its half, and the other half shows
 * that photo's picture. A click there switches the documents, and the canvas goes over to that side while both photos
 * stay where they are. Each half keeps its photo and its picture across that change, so nothing is drawn anew.
 */
export function TwoUpPane() {
  const chosen = useTwoUpStore((state) => state.tabId);
  const canvasOnRight = useTwoUpStore((state) => state.canvasOnRight);
  const tabId = useDocumentTabsStore((state) => twoUpTabId(state, chosen));
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId);
  const chosenTabId = useDocumentTabsStore(tabInFront);
  const activateRef = useRef<(at: PressPoint | null) => void>(() => {});
  const actions = useCanvasActionsView();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useLayoutEffect(() => {
    useTwoUpStore.getState().setSplit(true);
    return () => useTwoUpStore.getState().setSplit(false);
  }, []);
  useEffect(() => useDocumentTabsStore.subscribe((state, before) => {
    if (state.activeTabId === before.activeTabId) return;
    const { changeSides, tabId: shownId } = useTwoUpStore.getState();
    const shown = twoUpTabId(before, shownId);
    if (shown === null || state.activeTabId !== shown || before.activeTabId === null) {
      useTwoUpStore.getState().setApart({ x: 0, y: 0 });
      return;
    }
    // The canvas still has the view of the photo being left: the tab list changes first.
    const editor = useEditorStore.getState();
    const copy = actionsRef.current?.copyShownPhoto?.();
    if (copy) shownPhotos.set(before.activeTabId, { copy, revision: editor.document?.revision, viewport: editor.viewport, width: editor.canvasSize.width, height: editor.canvasSize.height });
    shownPhotos.delete(state.activeTabId);
    changeSides(before.activeTabId, editor.viewportFollowsCanvas ? null : canvasView(editor));
  }), []);
  useEffect(() => () => shownPhotos.clear(), []);

  const { loadAhead, letGo, onDrawn } = useLoadAhead(tabId);
  const activate = async (at: PressPoint | null) => {
    if (tabId === null || !actions || useDocumentTabsStore.getState().busy) return;
    if (at) swallowSecondPress(at);
    actions.applyOpenText?.();
    useDocumentTabsStore.getState().askForTab(tabId);
    await actions.switchDocumentTab(tabId);
    // The chrome is inert during a switch, which drops focus; a second press then switches back.
    if (!at) requestAnimationFrame(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-two-up-switch]')?.focus(); });
  };
  activateRef.current = (at) => { void activate(at); };
  const onActivate = useCallback((at: PressPoint | null) => activateRef.current(at), []);

  if (tabId === null || activeTabId === null) return null;
  const halves = [
    { id: canvasOnRight ? tabId : activeTabId, onRight: false },
    { id: canvasOnRight ? activeTabId : tabId, onRight: true },
  ];
  return (
    <>
      {halves.map(({ id, onRight }) => (
        <TwoUpHeader active={id === chosenTabId} key={`name-${id}`} onActivate={onActivate} onRight={onRight} second={id === tabId} tabId={id} />
      ))}
      <TwoUpSplitter />
      {halves.map(({ id, onRight }) => (
        <TwoUpPhoto key={`photo-${id}`} letGo={letGo} loadAhead={loadAhead} onActivate={onActivate} onDrawn={onDrawn} onRight={onRight} second={id === tabId} tabId={id} />
      ))}
    </>
  );
}

interface ShownPhoto { readonly copy: HTMLCanvasElement; readonly revision: number | undefined; readonly viewport: Viewport; readonly width: number; readonly height: number }
/**
 * What the canvas showed of each photo as it was left. The tab's own picture is about 1000 px long, so beside a zoomed
 * canvas it is soft: this lies over it, exactly as sharp as the photo just was.
 */
const shownPhotos = new Map<string, ShownPhoto>();

function ShownPhotoCopy({ tabId, viewport }: { tabId: string; viewport: Viewport }) {
  const revision = useDocumentTabsStore((state) => state.tabs.find((tab) => tab.id === tabId)?.session?.document?.revision);
  const kept = shownPhotos.get(tabId);
  const shown = kept?.revision === revision ? kept : undefined;
  const copy = shown?.copy;
  const place = useCallback((node: HTMLDivElement | null) => {
    if (!node || !copy) return;
    copy.className = 'h-full w-full';
    node.replaceChildren(copy);
  }, [copy]);
  if (!shown) return null;
  const scale = viewport.zoom / shown.viewport.zoom;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute left-0 top-0" ref={place} style={{ width: shown.width * scale, height: shown.height * scale,
      transform: `translate(${(viewport.panX - shown.viewport.panX * scale).toString()}px, ${(viewport.panY - shown.viewport.panY * scale).toString()}px)` }} />
  );
}

/** Where a click changed sides; null for a key. */
interface PressPoint { readonly x: number; readonly y: number }

/**
 * Holds back a double-click's second press, which lands on the same spot. A press elsewhere is the first stroke on the
 * photo that has just come over, and counts as soon as that photo is there.
 */
function swallowSecondPress(at: PressPoint): void {
  const stop = (event: MouseEvent) => {
    if (Math.hypot(event.clientX - at.x, event.clientY - at.y) > DOUBLE_CLICK_REACH_PX && !useDocumentTabsStore.getState().busy) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const names = ['pointerdown', 'mousedown', 'click', 'dblclick'] as const;
  for (const name of names) window.addEventListener(name, stop, true);
  window.setTimeout(() => { for (const name of names) window.removeEventListener(name, stop, true); }, DOUBLE_CLICK_MS);
}

/** Loads the second photo while the pointer is over it, and gives the memory back when nothing came of it. */
function useLoadAhead(tabId: string | null) {
  const actions = useCanvasActionsView();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const timer = useRef(0);
  const isOver = useRef(false);
  const loadAhead = useCallback(() => {
    isOver.current = true;
    window.clearTimeout(timer.current);
    if (tabId !== null) void actionsRef.current?.loadDocumentTabAhead?.(tabId);
  }, [tabId]);
  const release = useCallback(() => { actionsRef.current?.prepareAskSetPaging?.().catch(() => { /* A change of photos pages them itself. */ }); }, []);
  const letGo = useCallback(() => {
    window.clearTimeout(timer.current);
    isOver.current = false;
    timer.current = window.setTimeout(release, LET_GO_MS);
  }, [release]);
  /** Drawing the second photo loaded it too: unless the pointer is there, the memory goes back the same way. */
  const onDrawn = useCallback(() => { if (!isOver.current) letGo(); }, [letGo]);
  // Another photo in the second half, or Two Up closed: only the open photo stays loaded.
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    if (tabId !== null && useDocumentTabsStore.getState().activeTabId !== tabId) release();
  }, [release, tabId]);
  return { loadAhead, letGo, onDrawn };
}
const LET_GO_MS = 8000;

const NAME = 'min-w-0 truncate px-2 text-[12px] font-medium';
/** It takes the header's ink, which is light on the dark photo area in both themes. */
const GLYPH = 'btn focus-ring mo-press inline-grid h-7 w-7 shrink-0 place-items-center rounded-inner bg-transparent text-inherit opacity-70 transition-opacity duration-150 ease-pro hover:opacity-100 focus-visible:opacity-100';

function TwoUpHeader({ active, onActivate, onRight, second, tabId }: {
  active: boolean; onActivate: (at: PressPoint | null) => void; onRight: boolean; second: boolean; tabId: string;
}) {
  const title = useDocumentTabsStore((state) => { const tab = state.tabs.find((candidate) => candidate.id === tabId); return tab?.displayTitle ?? tab?.title ?? ''; });
  const blocked = useDocumentTabsStore((state) => state.busy);
  // Flat pairs, so a background preview refresh does not re-render the header.
  const choices = useDocumentTabsStore(useShallow((state) => (second ? state.tabs
    .filter((tab) => tab.kind === 'document' && tab.id !== state.activeTabId)
    .flatMap((tab) => [tab.id, tab.displayTitle ?? tab.title]) : [])));
  const items = useMemo(() => Array.from({ length: choices.length / 2 }, (_, index) => {
    const id = choices[index * 2]!;
    return { label: shortenName(choices[index * 2 + 1]!, 40), checked: id === tabId, onSelect: () => useTwoUpStore.getState().show(id) };
  }), [choices, tabId]);
  return (
    // The active photo's name stands on the photo area's own colour, as its tab does; the other lies on the bar.
    <header className={`flex min-w-0 items-center gap-0.5 pl-1.5 pr-1 transition-colors duration-150 ease-pro ${active ? "bg-canvas text-primary [[data-theme='light']_&]:text-on-canvas" : 'bg-panel text-muted shadow-[inset_0_-1px_0_var(--hairline)]'}`}
      data-two-up-active={active || undefined} data-two-up-controls="true" style={{ gridColumn: twoUpColumn(onRight), gridRow: 1 }}>
      <div className="flex min-w-0 flex-1 items-center">
        {second ? (
          <Tooltip content={COPY.switchTip(title)} side="bottom">
            <button aria-disabled={blocked || undefined} aria-label={COPY.switchLabel(title)} className={`${NAME} focus-ring h-7 rounded-inner text-left transition-colors duration-150 ease-pro hover:text-primary`}
              data-two-up-switch="true" onClick={(event) => onActivate(event.detail === 0 ? null : { x: event.clientX, y: event.clientY })} type="button">{title}</button>
          </Tooltip>
        ) : <span className={NAME} title={title}>{title}</span>}
        {items.length > 1 ? (
          <Dropdown items={items} triggerTooltip={COPY.choose} triggerTooltipSide="bottom" trigger={(
            <button aria-label={`${title}. ${COPY.choose}`} className={GLYPH} type="button"><ChevronDown aria-hidden="true" className="h-3.5 w-3.5" /></button>
          )} />
        ) : null}
      </div>
      {onRight ? (
        <Tooltip content={COPY.close} side="bottom">
          <button aria-label={COPY.close} className={GLYPH} data-two-up-close="true" onClick={() => useTwoUpStore.getState().setOpen(false)} type="button">
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </Tooltip>
      ) : null}
    </header>
  );
}

interface TwoUpPhotoProps {
  letGo: () => void; loadAhead: () => void; onActivate: (at: PressPoint | null) => void; onDrawn: () => void; onRight: boolean; second: boolean; tabId: string;
}

/** One half's photo. Under the canvas it is only its picture, ready for when the canvas leaves. */
function TwoUpPhoto(props: TwoUpPhotoProps) {
  const { onRight, second, tabId } = props;
  const halfRef = useRef<HTMLElement | null>(null);
  const { title, preview, width, height } = useDocumentTabsStore(useShallow((state) => {
    const tab = state.tabs.find((candidate) => candidate.id === tabId);
    const document = tab?.session?.document;
    return { title: tab?.displayTitle ?? tab?.title ?? '', preview: tab?.preview, width: document?.width ?? 0, height: document?.height ?? 0 };
  }));
  useLayoutEffect(() => (second && halfRef.current ? publishTwoUpWidth(halfRef.current, onRight) : undefined), [onRight, second]);
  return (
    <section aria-hidden={!second || undefined} aria-label={COPY.pane(title)} className="flex min-h-0 min-w-0 flex-col bg-canvas" data-two-up-pane={second || undefined}
      ref={halfRef} style={{ gridColumn: twoUpColumn(onRight), gridRow: 2 }}>
      {preview && width > 0 && height > 0
        ? <TwoUpPicture {...props} height={height} preview={preview} title={title} width={width} />
        : second ? (
          <div className="grid min-h-0 flex-1 place-content-center gap-1 px-6 text-center text-[12px]">
            <p className="font-medium text-secondary">{COPY.missing}</p>
            <p className="text-muted">{COPY.missingHint}</p>
          </div>
        ) : null}
    </section>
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

/** The view a photo keeps while it is not the open one: the one it was given here, else the one its tab was left with. Null fits it. */
function restingView(tabId: string, own: TwoUpView | undefined): TwoUpView | null {
  if (own) return own;
  const session = useDocumentTabsStore.getState().tabs.find((tab) => tab.id === tabId)?.session;
  return session?.document && !session.viewportFollowsCanvas && session.viewportBox
    ? viewFromViewport(session.viewport, session.document, session.viewportBox) : null;
}

function TwoUpPicture({ letGo, loadAhead, onActivate, onDrawn, second, tabId, title, preview, width, height }: TwoUpPhotoProps & { title: string; preview: string; width: number; height: number }) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<BoxSize | null>(null);
  const [dragging, setDragging] = useState(false);
  const press = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const wheelRun = useRef<WheelRun | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; start: Viewport } | null>(null);
  const photo = useMemo(() => ({ width, height }), [height, width]);
  const synced = useTwoUpStore((state) => state.synced);
  const own = useTwoUpStore((state) => state.views[tabId]);
  const apart = useTwoUpStore((state) => state.apart);
  const linked = synced && second;
  // A fitted canvas has no zoom to share: a portrait beside a landscape is fitted to its own half.
  const canvasLooks = useEditorStore(useShallow((state) => (linked && !state.viewportFollowsCanvas ? canvasView(state) : null)));
  // The same Fit as the canvas, in the same room, so a fitted photo does not move when the canvas comes over.
  const canvasSize = useEditorStore((state) => state.canvasSize);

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
  // TwoUpPane has no vertical ruler of its own, so drop only the main canvas's left ruler inset.
  const paneCanvasSize = box
    ? { ...canvasSize, ...box, fitInsets: canvasSize.fitInsets ? { top: canvasSize.fitInsets.top, bottom: canvasSize.fitInsets.bottom } : undefined }
    : null;
  const view = !linked ? restingView(tabId, own) : canvasLooks && { zoom: canvasLooks.zoom, x: canvasLooks.x + apart.x, y: canvasLooks.y + apart.y };
  const viewport = !measured || !paneCanvasSize ? null : view ? viewportFromView(view, photo, box)
    : fitToWindowViewport({ canvasSize: paneCanvasSize, document: photo });

  const arrivalRef = useRef(view);
  arrivalRef.current = view;
  useEffect(() => (second ? provideTwoUpArrival((asked) => {
    if (asked !== tabId) return null;
    const { canvasSize: room } = useEditorStore.getState();
    // Measured for the canvas as it is now: when its half has another size, it centers the view again there.
    return arrivalRef.current ? { kind: 'view', viewport: viewportFromView(arrivalRef.current, photo, room) } : { kind: 'fit' };
  }) : undefined), [photo, second, tabId]);

  const apply = (view: TwoUpView) => {
    if (linked) moveCanvas({ zoom: view.zoom, x: view.x - apart.x, y: view.y - apart.y });
    else useTwoUpStore.getState().setView(tabId, view);
  };
  const panTo = (from: Viewport, panX: number, panY: number, alone = false) => {
    if (!box) return;
    const next = viewFromViewport({ ...from, ...panWithinReach(from, { panX, panY }, photo, { ...box, dpr: 1 }) }, photo, box);
    if (alone && canvasLooks) useTwoUpStore.getState().setApart({ x: next.x - canvasLooks.x, y: next.y - canvasLooks.y });
    else apply(next);
  };
  const zoomTo = (zoom: number) => {
    if (viewport && box) apply(viewFromViewport(zoomViewportAt(viewport, zoom / viewport.zoom, { x: box.width / 2, y: box.height / 2 }), photo, box));
  };
  const step = (direction: ZoomStepDirection) => { if (viewport) zoomTo(nextZoomPercent(viewport.zoom, direction) / 100); };
  const fit = () => {
    if (linked) useEditorStore.getState().fitToWindow();
    else if (box && paneCanvasSize) {
      const fitted = fitToWindowViewport({ canvasSize: paneCanvasSize, document: photo });
      useTwoUpStore.getState().setView(tabId, viewFromViewport(fitted, photo, box));
    }
  };
  const setSynced = (next: boolean) => {
    // Unlinking leaves the pane where it is instead of jumping back to an older view.
    if (!next && viewport && box) useTwoUpStore.getState().setView(tabId, viewFromViewport(viewport, photo, box));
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
    press.current = event.button === 0 ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY } : null;
    if (press.current) loadAhead();
    else setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (press.current?.pointerId === event.pointerId) {
      if (Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) <= CLICK_REACH_PX) return;
      press.current = null;
      setDragging(true);
    }
    const held = drag.current;
    if (held?.pointerId === event.pointerId) panTo(held.start, held.start.panX + event.clientX - held.x, held.start.panY + event.clientY - held.y, event.shiftKey);
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    const clicked = event.type === 'pointerup' && press.current !== null;
    press.current = null;
    if (clicked) onActivate({ x: event.clientX, y: event.clientY });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!viewport || event.altKey || event.ctrlKey || event.metaKey) return;
    const reach = event.shiftKey ? KEY_PAN_PX * 5 : KEY_PAN_PX;
    switch (event.key) {
      case 'ArrowLeft': panTo(viewport, viewport.panX + reach, viewport.panY); break;
      case 'ArrowRight': panTo(viewport, viewport.panX - reach, viewport.panY); break;
      case 'ArrowUp': panTo(viewport, viewport.panX, viewport.panY + reach); break;
      case 'ArrowDown': panTo(viewport, viewport.panX, viewport.panY - reach); break;
      case 'Enter': case ' ': if (!event.repeat) onActivate(null); break;
      default: return;
    }
    // Handled here, or the canvas would nudge the active layer with the same key.
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden" onPointerEnter={second ? loadAhead : undefined} onPointerLeave={second ? letGo : undefined}>
      <div aria-label={second ? COPY.pane(title) : undefined} className={`focus-ring-overlay absolute inset-0 touch-none overflow-hidden outline-none ${dragging ? 'cursor-grabbing' : 'cursor-default'}`}
        data-two-up-stage={second || undefined} data-two-up-tab={tabId} onKeyDown={onKeyDown} onLostPointerCapture={endDrag} onPointerCancel={endDrag}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag}
        ref={bindStage} role={second ? 'group' : undefined} tabIndex={second ? 0 : undefined}>
        {viewport ? (
          <img alt="" className="pointer-events-none absolute left-0 top-0 max-w-none select-none" decoding="sync" draggable={false} src={preview}
            style={{ width: width * viewport.zoom, height: height * viewport.zoom, ...canvasCheckerAt(viewport.panX, viewport.panY), transform: `translate(${viewport.panX.toString()}px, ${viewport.panY.toString()}px)` }} />
        ) : null}
        {/* The copy is as sharp as the photo was when it was left; zoomed since, the newly drawn part goes over it. */}
        {viewport && second ? <ShownPhotoCopy tabId={tabId} viewport={viewport} /> : null}
        {viewport && box && second ? <TwoUpSharpPhoto box={box} onDrawn={onDrawn} tabId={tabId} viewport={viewport} /> : null}
      </div>
      {viewport && second ? <TwoUpZoomBar onFit={fit} onStep={step} onSync={setSynced} onZoom={zoomTo} synced={synced} zoom={viewport.zoom} /> : null}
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
    <div className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 rounded-floating floating-material p-1 shadow-floating ring-1 ring-inset ring-border" data-two-up-controls="true" data-two-up-zoom="true">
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
      <Tooltip content={COPY.syncTip} side="top">
        <button aria-label={COPY.sync} aria-pressed={synced} className={BUTTON_ICON_TOGGLE} onClick={() => onSync(!synced)} type="button"><Link2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </Tooltip>
    </div>
  );
}

function TwoUpSplitter() {
  const splitterRef = useRef<HTMLDivElement | null>(null);
  const share = useTwoUpStore((state) => state.share);
  const drag = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const stageWidth = () => splitterRef.current?.parentElement?.clientWidth ?? 0;
  const paneWidth = () => {
    const splitter = splitterRef.current;
    return splitter?.parentElement ? splitter.parentElement.getBoundingClientRect().right - splitter.getBoundingClientRect().right : 0;
  };
  const resize = (width: number) => {
    const stage = stageWidth();
    if (stage <= 0) return;
    const least = Math.min(TWO_UP_HALF_MIN_PX, stage * 0.45);
    useTwoUpStore.getState().setShare((Math.max(least, Math.min(stage - least - TWO_UP_SPLITTER_PX, width)) + TWO_UP_SPLITTER_PX / 2) / stage);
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
        className="group focus-ring graphite-dock-divider relative grid cursor-col-resize touch-none place-items-center border-x border-strong bg-panel-raised transition-colors duration-150 ease-pro hover:bg-accent-muted focus:bg-accent-muted"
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
        ref={splitterRef}
        role="separator"
        style={{ gridColumn: 2, gridRow: '1 / 3' }}
        tabIndex={0}
      >
        <span aria-hidden="true" className="pointer-events-none h-8 w-0.5 rounded-full bg-border transition-colors duration-150 ease-pro group-hover:bg-accent group-focus:bg-accent" />
      </div>
    </Tooltip>
  );
}
