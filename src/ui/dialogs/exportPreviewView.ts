export interface PreviewBox { readonly width: number; readonly height: number }

export interface PreviewRect extends PreviewBox { readonly left: number; readonly top: number }

export interface ExportPreviewViewState {
  readonly mode: 'fit' | 'free';
  /** Screen pixels per pixel of the exported file; used in free mode. */
  readonly zoom: number;
  /** The point of the picture at the middle of the frame, 0–1. */
  readonly x: number;
  readonly y: number;
  /** A button or double-click moved the view, so it may glide there; a wheel or a drag stays with the hand. */
  readonly glide: boolean;
}

export interface ExportPreviewLayout {
  readonly zoom: number;
  readonly fitZoom: number;
  readonly left: number;
  readonly top: number;
  readonly pannable: boolean;
}

export interface ExportPreviewView {
  get: () => ExportPreviewViewState;
  set: (state: ExportPreviewViewState) => void;
  subscribe: (listener: () => void) => () => void;
  fit: (glide?: boolean) => void;
  actual: () => void;
  zoomBy: (direction: 1 | -1) => void;
  /** Reported by the frame: where Fit is, so stepping out ends there. */
  setFitZoom: (zoom: number) => void;
  getZoom: () => number;
  /** The part of the file inside the frame, in the file's pixels; reported by the frame, null until it is measured. */
  getShown: () => PreviewRect | null;
  setShown: (shown: PreviewRect | null) => void;
  subscribeShown: (listener: () => void) => () => void;
}

const MAX_ZOOM = 8;
const ZOOM_STEPS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8] as const;
const FIT: ExportPreviewViewState = { mode: 'fit', zoom: 1, x: 0.5, y: 0.5, glide: false };

/** Held outside React: a wheel or a drag redraws the frame, not the whole dialog. */
export function createExportPreviewView(): ExportPreviewView {
  let state = FIT;
  let fitZoom = 1;
  let shown: PreviewRect | null = null;
  const shownListeners = new Set<() => void>();
  const listeners = new Set<() => void>();
  const publish = () => { for (const listener of [...listeners]) listener(); };
  const set = (next: ExportPreviewViewState) => {
    state = next;
    publish();
  };
  const getZoom = () => state.mode === 'fit' ? fitZoom : state.zoom;
  const zoomTo = (zoom: number) => set(zoom <= fitZoom ? { ...FIT, glide: true } : { ...state, mode: 'free', zoom, glide: true });
  return {
    get: () => state,
    set,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    fit: (glide = true) => set({ ...FIT, glide }),
    actual: () => set({ ...state, mode: 'free', zoom: 1, glide: true }),
    zoomBy: (direction) => {
      const zoom = getZoom();
      const next = direction > 0 ? ZOOM_STEPS.find((step) => step > zoom * 1.01)
        : [...ZOOM_STEPS].reverse().find((step) => step < zoom * 0.99);
      if (next !== undefined) zoomTo(next);
    },
    setFitZoom: (zoom) => {
      if (zoom === fitZoom) return;
      fitZoom = zoom;
      publish();
    },
    getZoom,
    getShown: () => shown,
    setShown: (next) => {
      if (next === shown || (next && shown && next.left === shown.left && next.top === shown.top
        && next.width === shown.width && next.height === shown.height)) return;
      shown = next;
      for (const listener of [...shownListeners]) listener();
    },
    subscribeShown: (listener) => { shownListeners.add(listener); return () => shownListeners.delete(listener); },
  };
}

/** A picture smaller than the frame sits in its middle; a larger one covers it, with `margin` to spare at its edges. */
function place(frame: number, extent: number, at: number, margin: number): number {
  return extent <= frame ? (frame - extent) / 2 : Math.min(margin, Math.max(frame - extent - margin, frame / 2 - at * extent));
}

export function exportPreviewLayout(state: ExportPreviewViewState, frame: PreviewBox, picture: PreviewBox, margin: number): ExportPreviewLayout {
  const measured = frame.width > 0 && frame.height > 0 && picture.width > 0 && picture.height > 0;
  const fitZoom = measured
    ? Math.min(1, Math.max(1, frame.width - margin * 2) / picture.width, Math.max(1, frame.height - margin * 2) / picture.height) : 1;
  const zoom = state.mode === 'fit' ? fitZoom : state.zoom;
  const width = picture.width * zoom, height = picture.height * zoom;
  return {
    zoom, fitZoom,
    left: place(frame.width, width, state.mode === 'fit' ? 0.5 : state.x, margin),
    top: place(frame.height, height, state.mode === 'fit' ? 0.5 : state.y, margin),
    pannable: measured && (width > frame.width || height > frame.height),
  };
}

const centre = (frame: number, start: number, extent: number) => extent > 0 ? (frame / 2 - start) / extent : 0.5;

export function exportPreviewPan(layout: ExportPreviewLayout, frame: PreviewBox, picture: PreviewBox, dx: number, dy: number): ExportPreviewViewState {
  if (!layout.pannable) return { ...FIT, mode: layout.zoom === layout.fitZoom ? 'fit' : 'free', zoom: layout.zoom };
  return {
    mode: 'free', zoom: layout.zoom, glide: false,
    x: centre(frame.width, layout.left + dx, picture.width * layout.zoom),
    y: centre(frame.height, layout.top + dy, picture.height * layout.zoom),
  };
}

/** Zooms so the picture stays under `point`; at or below Fit the view is Fit again. */
export function exportPreviewZoomAt(layout: ExportPreviewLayout, frame: PreviewBox, picture: PreviewBox, wanted: number, point: { x: number; y: number }): ExportPreviewViewState {
  const zoom = Math.min(MAX_ZOOM, wanted);
  if (zoom <= layout.fitZoom) return FIT;
  const ratio = zoom / layout.zoom;
  return {
    mode: 'free', zoom, glide: false,
    x: centre(frame.width, point.x - (point.x - layout.left) * ratio, picture.width * zoom),
    y: centre(frame.height, point.y - (point.y - layout.top) * ratio, picture.height * zoom),
  };
}

/** The part of the picture inside the frame, in the frame's pixels; null when too little shows to compare. */
export function exportPreviewSpan(layout: ExportPreviewLayout, frame: PreviewBox, picture: PreviewBox): PreviewRect | null {
  const left = Math.max(0, layout.left), top = Math.max(0, layout.top);
  const width = Math.min(frame.width, layout.left + picture.width * layout.zoom) - left;
  const height = Math.min(frame.height, layout.top + picture.height * layout.zoom) - top;
  return width >= 48 && height >= 48 ? { left, top, width, height } : null;
}

/** The compare divider's slider keys: arrows step 2% (10% with Shift), Home and End go to the ends. Null for any other key. */
export function exportDividerKey(fraction: number, key: string, shift: boolean): number | null {
  const step = shift ? 0.1 : 0.02;
  if (key === 'Home') return 0;
  if (key === 'End') return 1;
  const by = key === 'ArrowLeft' || key === 'ArrowDown' ? -step : key === 'ArrowRight' || key === 'ArrowUp' ? step : null;
  return by === null ? null : Math.min(1, Math.max(0, Math.round((fraction + by) * 100) / 100));
}
