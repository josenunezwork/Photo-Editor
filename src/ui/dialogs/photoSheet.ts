import { useCallback, useEffect, useId, useRef, useSyncExternalStore, type CSSProperties } from 'react';

import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import { useEditorStore } from '@/state/editorStore';

/** A sheet that changes what is on the photo leaves it sharp: no scrim, no blur (docs/adr, "Photo sheets"). */
export const PHOTO_SHEET_OVERLAY_CLASS = 'photo-sheet-backdrop !z-cover !bg-transparent !backdrop-blur-none';
/** Where a tool draws and takes presses on the photo while its sheet is open: over the canvas, under the zoom bar. */
export const PHOTO_TOOL_SURFACE_CLASS = 'fixed z-cover overflow-hidden';

const EDGE_GAP = 12;
/** Below this the canvas and the panels beside it have no side to stand at, so the sheet stays a centred dialog. */
const MIN_ROOM = 480;
/**
 * In rem, because sheets grow with the browser's text size. On a narrower canvas a sheet of up to 25rem would stand on
 * most of the photo, so it goes over the panels.
 */
const ROOMY_CANVAS_REM = 60;
/** The strips CanvasView draws inside the workspace; the sheet stands clear of the top one. */
export const PHOTO_RULER_TOP = 24;
export const PHOTO_RULER_LEFT = 28;
/** The document tabs' row, which a sheet over the panels may stand beside. */
const TAB_ROW = 32;

function photoWorkspace(): HTMLElement | null {
  return globalThis.document.getElementById('canvas-workspace');
}

/** "right,top,maxHeight" in client pixels, or '' for the centred place. A string, so an unchanged box is no render. */
function measurePlace(overPanels: boolean): string {
  const box = photoWorkspace()?.getBoundingClientRect();
  if (!box || window.innerWidth - box.left < MIN_ROOM) return '';
  const rem = parseFloat(getComputedStyle(globalThis.document.documentElement).fontSize) || 16;
  const aside = overPanels || box.width < ROOMY_CANVAS_REM * rem;
  const canvasTop = Math.max(0, box.top) + EDGE_GAP + (useEditorStore.getState().showRulers ? PHOTO_RULER_TOP : 0);
  const top = aside ? Math.max(EDGE_GAP, canvasTop - TAB_ROW) : canvasTop;
  return [
    (aside ? 0 : Math.max(0, window.innerWidth - box.right)) + EDGE_GAP,
    top,
    (aside ? window.innerHeight : Math.min(window.innerHeight, box.bottom)) - top - EDGE_GAP,
  ].map(Math.round).join(',');
}

function watchPlace(changed: () => void): () => void {
  const workspace = photoWorkspace();
  const observer = workspace && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(changed) : null;
  if (workspace) observer?.observe(workspace);
  window.addEventListener('resize', changed);
  const stopStore = useEditorStore.subscribe((next, previous) => { if (next.showRulers !== previous.showRulers) changed(); });
  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', changed);
    stopStore();
  };
}

const watchNothing = () => () => undefined;

/**
 * Seats a dialog surface at the top right of the canvas, or over the panels where the canvas is narrow. The surface keeps
 * its shared -50%/-50% centring transform, because its enter and exit keyframes restate it; the separate `translate`
 * property undoes the shift, so the corner is pinned at any height and the motion is the shared one. Swapping the
 * transform instead makes the sheet jump.
 */
export function usePhotoSheetStyle(open: boolean, overPanels = false): CSSProperties | undefined {
  const lastRef = useRef('');
  const ownerId = `photo-sheet:${useId()}`;
  useEffect(() => {
    if (!open) return undefined;
    publishSelectionOverlayActive(ownerId, true);
    return () => publishSelectionOverlayActive(ownerId, false);
  }, [open, ownerId]);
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
 * The seat over the panels at any width. They wait while a sheet is open, so the whole photo stays in sight. The sheet
 * starts level with the panels' own top.
 */
export function usePhotoSheetOverPanels(open: boolean): CSSProperties | undefined {
  return usePhotoSheetStyle(open, true);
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
