/**
 * `photoRect()` / `photoPoint(fx, fy)`: where the open document sits on screen, from the editor's
 * view transform (zoom, pan, document size) and the canvas container's client rect. This is the
 * inverse of the editor's own pointer mapping (`(client - container origin - pan) / zoom`), so a
 * real click at `photoPoint(fx, fy)` lands on that fraction of the photo. Never reads pixels.
 */
import { useEditorStore } from '@/state/editorStore';

import type { DriverPart } from '@/driver/driverApi';
import { CANVAS_CONTAINER_SELECTOR } from './navigate.part';

export interface PhotoView {
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
  readonly width: number;
  readonly height: number;
  /** The canvas container's client origin, in CSS pixels. */
  readonly originX: number;
  readonly originY: number;
}

/** The photo's client rect for a view, or null when the view has no drawable size. */
export function photoRectFor(view: PhotoView | null): DOMRect | null {
  if (!view || !(view.zoom > 0) || !(view.width > 0) || !(view.height > 0)) return null;
  return new DOMRect(view.originX + view.panX, view.originY + view.panY, view.width * view.zoom, view.height * view.zoom);
}

/** The client point at fraction (`fx`, `fy`) of the photo; fractions outside 0..1 are refused. */
export function photoPointFor(view: PhotoView | null, fx: number, fy: number): { x: number; y: number } | null {
  if (!Number.isFinite(fx) || !Number.isFinite(fy) || fx < 0 || fx > 1 || fy < 0 || fy > 1) return null;
  const rect = photoRectFor(view);
  return rect ? { x: rect.x + fx * rect.width, y: rect.y + fy * rect.height } : null;
}

/** The editor's current view, or null while the hub covers it or nothing is open. */
export function currentPhotoView(doc: Document): PhotoView | null {
  const state = useEditorStore.getState();
  if (state.hubOpen || !state.document) return null;
  const container = doc.querySelector(CANVAS_CONTAINER_SELECTOR);
  if (!container) return null;
  const box = container.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  const { zoom, panX, panY } = state.viewport;
  return { zoom, panX, panY, width: state.document.width, height: state.document.height, originX: box.left, originY: box.top };
}

const part: DriverPart = {
  name: 'canvas',
  install: (ctx) => ({
    photoRect: () => photoRectFor(currentPhotoView(ctx.document)),
    photoPoint: (fx, fy) => photoPointFor(currentPhotoView(ctx.document), fx, fy),
  }),
};
export default part;
