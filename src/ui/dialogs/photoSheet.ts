import { useCallback, useRef, useSyncExternalStore, type CSSProperties } from 'react';

import { useEditorStore } from '@/state/editorStore';

/** A sheet that changes what is on the photo leaves it sharp: no scrim, no blur (docs/adr, "Photo sheets"). */
export const PHOTO_SHEET_OVERLAY_CLASS = 'photo-sheet-backdrop !bg-transparent !backdrop-blur-none';

const EDGE_GAP = 12;
/** Below this the canvas has no side to stand at, so the sheet stays a centred dialog. */
const MIN_CANVAS_WIDTH = 480;
/** Below this canvas width, a 400 px sheet seated inside the canvas covers the photo; seat it over the right panel instead. */
const ROOMY_CANVAS_WIDTH = 960;
/** Enough right-side panel width (dock or Ask rail) to host a sheet beside the photo. */
const MIN_RIGHT_PANEL_WIDTH = 160;
/** Minimum window width where seating a sheet over the right panel leaves the photo readable. */
const MIN_PANEL_SEAT_WINDOW = 820;
/** Widest photo sheet; when the right panel is narrower, a seated sheet reaches the canvas bottom-right zoom bar. */
const MAX_PHOTO_SHEET_WIDTH = 420;
/** The strips CanvasView draws inside the workspace; the sheet stands clear of the top one. */
export const PHOTO_RULER_TOP = 24;
export const PHOTO_RULER_LEFT = 28;
/** The document tabs' row, which a sheet over the panels may stand beside. */
const TAB_ROW = 32;

function photoWorkspace(): HTMLElement | null {
  return globalThis.document.getElementById('canvas-workspace');
}

function canvasBottomBar(): HTMLElement | null {
  return globalThis.document.querySelector<HTMLElement>('[data-canvas-bottom-controls]');
}

/** "right,top,maxHeight" in client pixels, or '' for the centred place. A string, so an unchanged box is no render. */
function measurePlace(overPanels = false): string {
  const box = photoWorkspace()?.getBoundingClientRect();
  if (!box) return '';
  const rightPanel = Math.max(0, window.innerWidth - box.right);
  const seatOverPanels = overPanels
    ? window.innerWidth >= MIN_PANEL_SEAT_WINDOW
    : box.width < ROOMY_CANVAS_WIDTH && rightPanel >= MIN_RIGHT_PANEL_WIDTH && window.innerWidth >= MIN_PANEL_SEAT_WINDOW;
  if (!seatOverPanels && box.width < MIN_CANVAS_WIDTH) return '';
  const baseTop = Math.max(0, box.top) + EDGE_GAP + (useEditorStore.getState().showRulers ? PHOTO_RULER_TOP : 0);
  const top = seatOverPanels ? Math.max(EDGE_GAP, baseTop - TAB_ROW) : baseTop;
  const barBox = canvasBottomBar()?.getBoundingClientRect();
  const clearBottomBar = barBox !== undefined && barBox.height > 0 && (!seatOverPanels || rightPanel < MAX_PHOTO_SHEET_WIDTH + EDGE_GAP);
  const bottom = clearBottomBar ? Math.min(window.innerHeight, box.bottom, barBox.top) : Math.min(window.innerHeight, box.bottom);
  return [
    seatOverPanels ? EDGE_GAP : rightPanel + EDGE_GAP,
    top,
    Math.max(200, bottom - top - EDGE_GAP),
  ].map(Math.round).join(',');
}

function watchPlace(changed: () => void): () => void {
  const workspace = photoWorkspace();
  const bar = canvasBottomBar();
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(changed) : null;
  if (workspace) observer?.observe(workspace);
  if (bar) observer?.observe(bar);
  window.addEventListener('resize', changed);
  const stopStore = useEditorStore.subscribe((next, previous) => { if (next.showRulers !== previous.showRulers) changed(); });
  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', changed);
    stopStore();
  };
}

const watchNothing = () => () => undefined;

function useMeasuredPhotoSheet(open: boolean, overPanels: boolean): CSSProperties | undefined {
  const lastRef = useRef('');
  const place = useSyncExternalStore(
    open ? watchPlace : watchNothing,
    // While it animates out the sheet holds its last seat.
    useCallback(() => (open ? measurePlace(overPanels) : lastRef.current), [open, overPanels]),
  );
  lastRef.current = place;
  if (!place) return undefined;
  const [right, top, maxHeight] = place.split(',').map(Number);
  return { left: 'auto', maxHeight, right, top, translate: '50% 50%' };
}

/**
 * Seats a dialog surface at the top right of the canvas (or over the right panel on smaller viewports so it never covers
 * the photo). The surface keeps its shared -50%/-50% centring transform, because its enter and exit keyframes restate it;
 * the separate `translate` property undoes the shift, so the corner is pinned at any height and the motion is the shared one.
 */
export function usePhotoSheetStyle(open: boolean): CSSProperties | undefined {
  return useMeasuredPhotoSheet(open, false);
}

/**
 * The same seat moved over the panels, which wait while a sheet is open, so the whole photo stays in sight. The sheet
 * starts level with the panels' own top.
 */
export function usePhotoSheetOverPanels(open: boolean): CSSProperties | undefined {
  return useMeasuredPhotoSheet(open, true);
}

/** The document point under a client point, in pixels; null off the photo or outside the canvas. */
export function photoPointAt(clientX: number, clientY: number): { x: number; y: number } | null {
  const { document, viewport } = useEditorStore.getState();
  const box = photoWorkspace()?.getBoundingClientRect();
  if (!document || !box || clientX < box.left || clientX >= box.right || clientY < box.top || clientY >= box.bottom) return null;
  const x = (clientX - box.left - viewport.panX) / viewport.zoom;
  const y = (clientY - box.top - viewport.panY) / viewport.zoom;
  return x >= 0 && y >= 0 && x < document.width && y < document.height ? { x, y } : null;
}

export function isOverCanvas(clientX: number, clientY: number): boolean {
  const box = photoWorkspace()?.getBoundingClientRect();
  return Boolean(box && clientX >= box.left && clientX < box.right && clientY >= box.top && clientY < box.bottom);
}

/** The clear layer behind a photo sheet, which is what a press on the photo lands on while one is open. */
export function isPhotoSheetBackdrop(target: EventTarget | null): target is HTMLElement {
  return target instanceof HTMLElement && target.classList.contains('photo-sheet-backdrop');
}
