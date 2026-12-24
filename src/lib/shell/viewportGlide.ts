import type { Viewport } from '@/model/EditorValueTypes';

interface GlideState {
  readonly document: { readonly id: string } | null;
  readonly documentReplacementEpoch: number;
  readonly viewport: Viewport;
  readonly viewportFollowsCanvas: boolean;
  readonly canvasSize: { readonly width: number; readonly height: number };
  readonly setViewport: (viewport: Partial<Viewport>) => void;
  readonly fitToWindow: () => void;
}

type ReadGlideState = () => GlideState;

/** Long enough for the eye to follow the photo, short enough that a held zoom key never waits. */
export const VIEWPORT_GLIDE_MS = 140;

/** Lands the glide in flight at once, or null when the view is still. */
let landGlide: (() => void) | null = null;

/** False with reduced motion, or where nobody is watching: the view then simply lands. */
export function viewportMayGlide(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    && !window.document.hidden;
}

/**
 * The view part way from one camera to another. Zoom moves by equal ratios; the pan is linear in the zoom, which is
 * what holds the point both cameras agree on (the pointer, the canvas center) still on every frame between them.
 */
export function viewportBetween(from: Viewport, to: Viewport, progress: number): Viewport {
  const zoom = from.zoom * (to.zoom / from.zoom) ** progress;
  const share = to.zoom === from.zoom ? progress : (zoom - from.zoom) / (to.zoom - from.zoom);
  return {
    zoom,
    panX: from.panX + (to.panX - from.panX) * share,
    panY: from.panY + (to.panY - from.panY) * share,
  };
}

/** Finishes a glide in flight, so the next reader sees the view it was heading for. */
export function finishViewportGlide(): void {
  landGlide?.();
}

/**
 * Runs a view change and shows it as a short glide. The change itself is made at once, as ever; the glide then
 * replays it from the old view, so a refusal, a limit or a follow-the-window Fit is decided in one place. Only for a
 * person's own click or key: a command that reads the view straight back must call the action directly.
 *
 * A glide gives way to any other view change (wheel, drag, another photo). A press anywhere finishes it first, in the
 * capture phase, so the tool under the pointer reads the view it will act on.
 *
 * `headStartMs` skips the slow first frame, for changes that follow each other faster than a glide lasts.
 */
export function glideViewportChange(readState: ReadGlideState, change: () => unknown, headStartMs = 0): void {
  const from = readState().viewport;
  finishViewportGlide();
  const { document } = readState();
  change();
  if (readState().document === document) replayViewportGlide(readState, from, headStartMs);
}

/** Shows the change just made to the view as a glide from `from`, the view before it. */
export function replayViewportGlide(readState: ReadGlideState, from: Viewport, headStartMs = 0): void {
  finishViewportGlide();
  const after = readState();
  const to = after.viewport;
  if (!after.document || !viewportMayGlide() || !(from.zoom > 0) || !(to.zoom > 0)
    || (from.zoom === to.zoom && from.panX === to.panX && from.panY === to.panY)) return;

  const { documentReplacementEpoch: epoch, canvasSize, viewportFollowsCanvas: follows } = after;
  const documentId = after.document.id;
  const startedAt = performance.now() - headStartMs;
  let written = to;
  let frame = 0;
  const stop = () => {
    window.cancelAnimationFrame(frame);
    window.removeEventListener('pointerdown', land, true);
    if (landGlide === land) landGlide = null;
  };
  /** A panel opening mid-glide only slides the view; the zoom still says whether anything else took it over. */
  const resized = (state: GlideState) => state.canvasSize !== canvasSize;
  /** The view is still where this glide put it, of the same photo. */
  const owns = (state: GlideState) => state.document?.id === documentId && state.documentReplacementEpoch === epoch
    && (state.viewport === written || (resized(state) && state.viewport.zoom === written.zoom));
  const publish = (viewport: Viewport) => {
    try {
      readState().setViewport(viewport);
      written = readState().viewport;
      return true;
    } catch {
      // The workspace is refusing view changes; leave the view as it is.
      stop();
      return false;
    }
  };
  function land() {
    const state = readState();
    stop();
    if (!owns(state)) return;
    try {
      if (follows) state.fitToWindow();
      else state.setViewport({
        zoom: to.zoom,
        panX: to.panX + state.viewport.panX - written.panX,
        panY: to.panY + state.viewport.panY - written.panY,
      });
    } catch { /* As in publish. */ }
  }
  const tick = () => {
    const progress = Math.min(1, (performance.now() - startedAt) / VIEWPORT_GLIDE_MS);
    const state = readState();
    if (progress >= 1 || resized(state)) { land(); return; }
    if (!owns(state)) { stop(); return; }
    if (publish(viewportBetween(from, to, 1 - (1 - progress) ** 3))) frame = window.requestAnimationFrame(tick);
  };

  landGlide = land;
  window.addEventListener('pointerdown', land, true);
  if (publish(from)) frame = window.requestAnimationFrame(tick);
}
