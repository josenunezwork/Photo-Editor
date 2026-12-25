import { clampViewportZoom } from '@/lib/shell/viewportZoom';
import type { Viewport } from '@/model/EditorValueTypes';
import type { TwoUpView } from '@/state/twoUpStore';

export interface BoxSize { readonly width: number; readonly height: number }

/** The center form survives a resized pane and carries between two boxes of different sizes. */
export function viewFromViewport(viewport: Viewport, photo: BoxSize, box: BoxSize): TwoUpView {
  return {
    zoom: viewport.zoom,
    x: (box.width / 2 - viewport.panX) / (photo.width * viewport.zoom),
    y: (box.height / 2 - viewport.panY) / (photo.height * viewport.zoom),
  };
}

export function viewportFromView(view: TwoUpView, photo: BoxSize, box: BoxSize): Viewport {
  return {
    zoom: view.zoom,
    panX: Math.round(box.width / 2 - view.x * photo.width * view.zoom),
    panY: Math.round(box.height / 2 - view.y * photo.height * view.zoom),
  };
}

/** Zooms by a factor while the photo point under `point` stays under it. */
export function zoomViewportAt(viewport: Viewport, factor: number, point: { x: number; y: number }): Viewport {
  const zoom = clampViewportZoom(viewport.zoom * factor);
  const scale = zoom / viewport.zoom;
  return { zoom, panX: point.x - (point.x - viewport.panX) * scale, panY: point.y - (point.y - viewport.panY) * scale };
}
