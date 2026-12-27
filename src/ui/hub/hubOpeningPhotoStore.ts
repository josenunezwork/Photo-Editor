import { useSyncExternalStore } from 'react';

import {
  clearHubOpenTransitionFrame,
  getHubOpenTransitionFrame,
  setHubOpenTransitionFrame,
} from '@/lib/shell/hubOpenTransition';
import { sideFitMargin } from '@/state/slices/viewportSlice';

/**
 * The one photo being opened from the Hub, shown at once while the real open runs (`HubOpeningPhoto`).
 * Only the single-photo open from a Hub drop or pick sets it; multi-file, folder and project drops never do.
 *
 * Ownership of the object URL is the contract here. The store creates it and revokes it when the open fails,
 * is refused or is replaced. When the open succeeds, the URL is handed to the editor stage's transition frame
 * (`hubOpenTransition`), which keeps the same picture under the editor until its first painted frame and then
 * revokes it. Nothing else may revoke it, or the hand-off shows an empty stage for a frame.
 */
export interface HubOpeningPhotoState {
  readonly token: object;
  readonly url: string;
  readonly name: string;
}

/** Edges of the editor's canvas box, in page pixels from each side of the window. */
export interface EditorCanvasEdges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface HubOpeningPhotoBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The editor's canvas box on a desktop window with the default layout: the 52 px tool rail, the 41 px menu bar
 * plus the 72 px options bar and tab strip, the 360 px Ask column (with its 4 px gap) and the 52 px panel rail,
 * and the 27 px status bar. Measured at 1440×900 and 1280×720; replaced by the measured box after any open, which is
 * stored (`EDGES_STORAGE_KEY`) so the next session's first open lands in a Pro rail or resized Ask layout too.
 */
export const DEFAULT_EDITOR_CANVAS_EDGES: EditorCanvasEdges = Object.freeze({ left: 52, top: 113, right: 416, bottom: 27 });

/** The editor's initial fit keeps this top/bottom margin (and side margin from 800 px up) inside the canvas box (`fitViewport` in viewportSlice). */
export const EDITOR_FIT_MARGIN = 56;

/** Formats every desktop browser can draw in an <img>; HEIC, TIFF, PSD and RAW keep the plain status line. */
const PREVIEWABLE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp']);
const PREVIEWABLE_EXTENSION = /\.(?:jpe?g|png|webp|gif|avif|bmp)$/i;

/** The last measured canvas box, kept on this device so a session's first open uses the person's own layout. */
const EDGES_STORAGE_KEY = 'gimpshop:hubOpeningCanvasEdges';

let current: HubOpeningPhotoState | null = null;
let editorEdges: EditorCanvasEdges | null = null;
const listeners = new Set<() => void>();

function publish(next: HubOpeningPhotoState | null): void {
  current = next;
  for (const listener of [...listeners]) listener();
}

function revoke(url: string): void {
  if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

/** Takes the stage frame back if it still shows this URL, then revokes the URL. */
function release(state: HubOpeningPhotoState): void {
  if (getHubOpenTransitionFrame()?.src === state.url) clearHubOpenTransitionFrame();
  revoke(state.url);
}

export function hubOpeningPhotoIsPreviewable(file: Pick<File, 'name' | 'type'>): boolean {
  return file.type ? PREVIEWABLE_TYPES.has(file.type.toLowerCase()) : PREVIEWABLE_EXTENSION.test(file.name);
}

/**
 * Shows `file` on the Hub at once. Returns the token the caller settles with, or null when the browser cannot
 * draw this format (the Hub then keeps its status line). A photo already showing is released first.
 */
export function beginHubOpeningPhoto(file: File): object | null {
  if (current) {
    release(current);
    publish(null);
  }
  if (!hubOpeningPhotoIsPreviewable(file) || typeof URL.createObjectURL !== 'function') return null;
  const url = URL.createObjectURL(file);
  const token = Object.freeze({});
  // The stage frame is only drawn once the Hub has closed on an open document, so setting it now is invisible
  // until the editor takes over. It does not own the URL yet (no revokeOnClear): this store still does.
  setHubOpenTransitionFrame({ src: url, width: 0, height: 0 });
  publish({ token, url, name: file.name });
  return token;
}

/**
 * Ends the preview for `token`. On success the URL moves to the stage frame, which revokes it after the editor's
 * first painted frame; when that frame has already painted, it is revoked here. On failure it is revoked now.
 * A stale token (a newer photo replaced this one) does nothing.
 */
export function settleHubOpeningPhoto(token: object | null, opened: boolean): void {
  if (!token || current?.token !== token) return;
  const state = current;
  const frame = getHubOpenTransitionFrame();
  if (opened && frame?.src === state.url) setHubOpenTransitionFrame({ ...frame, revokeOnClear: true });
  else release(state);
  publish(null);
  if (opened) rememberEditorCanvasBoxSoon();
}

/** The <img> could not decode it (a misnamed file): drop the preview so the Hub shows its status line. */
export function abandonHubOpeningPhoto(token: object): void {
  if (current?.token !== token) return;
  release(current);
  publish(null);
}

export function getHubOpeningPhoto(): HubOpeningPhotoState | null {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHubOpeningPhoto(): HubOpeningPhotoState | null {
  return useSyncExternalStore(subscribe, getHubOpeningPhoto, getHubOpeningPhoto);
}

/**
 * Where the editor will fit the photo: its canvas box less the initial fit margin. An <img> with object-fit:
 * contain in this box lands on the same pixels as the editor's first fitted frame, without knowing the photo's size.
 */
export function hubOpeningPhotoBox(windowWidth: number, windowHeight: number, edges: EditorCanvasEdges = getEditorCanvasEdges()): HubOpeningPhotoBox {
  const sideMargin = sideFitMargin(windowWidth - edges.left - edges.right);
  const left = edges.left + sideMargin;
  const top = edges.top + EDITOR_FIT_MARGIN;
  return {
    left,
    top,
    width: Math.max(1, windowWidth - edges.right - sideMargin - left),
    height: Math.max(1, windowHeight - edges.bottom - EDITOR_FIT_MARGIN - top),
  };
}

function validEdges(value: unknown): value is EditorCanvasEdges {
  if (!value || typeof value !== 'object') return false;
  const edges = value as Record<string, unknown>;
  return (['left', 'top', 'right', 'bottom'] as const).every((side) => typeof edges[side] === 'number' && Number.isFinite(edges[side]) && edges[side] >= 0);
}

function storedEdges(): EditorCanvasEdges | null {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(EDGES_STORAGE_KEY) ?? 'null');
    return validEdges(parsed) ? Object.freeze({ left: parsed.left, top: parsed.top, right: parsed.right, bottom: parsed.bottom }) : null;
  } catch {
    return null;
  }
}

export function getEditorCanvasEdges(): EditorCanvasEdges {
  editorEdges ??= storedEdges() ?? DEFAULT_EDITOR_CANVAS_EDGES;
  return editorEdges;
}

/** Records the editor's real canvas box, so the next Hub open lands where this layout (Pro rail, Ask width) puts it. */
export function rememberEditorCanvasEdges(rect: Readonly<{ left: number; top: number; right: number; bottom: number }>, windowWidth: number, windowHeight: number): void {
  const edges = { left: rect.left, top: rect.top, right: windowWidth - rect.right, bottom: windowHeight - rect.bottom };
  if (validEdges(edges) && rect.right - rect.left > 2 * EDITOR_FIT_MARGIN && rect.bottom - rect.top > 2 * EDITOR_FIT_MARGIN) {
    editorEdges = Object.freeze(edges);
    try {
      globalThis.localStorage?.setItem(EDGES_STORAGE_KEY, JSON.stringify(edges));
    } catch {
      // Storage full or blocked: this session still uses the measured box.
    }
  }
}

/** Measures the canvas once the editor's chrome has laid out (two frames after the open settles). */
function rememberEditorCanvasBoxSoon(): void {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    const canvas = document.querySelector('[data-canvas-tool-surface]');
    if (canvas) rememberEditorCanvasEdges(canvas.getBoundingClientRect(), window.innerWidth, window.innerHeight);
  }));
}

/** Test seam: forget the photo and the measured layout without revoking anything. */
export function resetHubOpeningPhotoForTests(): void {
  current = null;
  editorEdges = null;
  try { globalThis.localStorage?.removeItem(EDGES_STORAGE_KEY); } catch { /* no storage in this environment */ }
  listeners.clear();
}
