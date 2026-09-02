import type { Point } from '@/model/types';

export interface PinchViewportStart {
  anchor: Point;
  startDistance: number;
  startZoom: number;
}

export interface PinchViewport {
  panX: number;
  panY: number;
  zoom: number;
}

export function viewportForPinch(
  start: PinchViewportStart,
  first: Point,
  second: Point,
  minZoom = 0.02,
  maxZoom = 64,
): PinchViewport {
  const distance = Math.max(1, Math.hypot(second.x - first.x, second.y - first.y));
  const startDistance = Math.max(1, start.startDistance);
  const zoom = Math.min(maxZoom, Math.max(minZoom, start.startZoom * distance / startDistance));
  const center = {
    x: (first.x + second.x) * 0.5,
    y: (first.y + second.y) * 0.5,
  };

  return {
    zoom,
    panX: center.x - start.anchor.x * zoom,
    panY: center.y - start.anchor.y * zoom,
  };
}
