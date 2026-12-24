import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import { PIXEL_GRID_MIN_ZOOM } from '@/ui/canvas/photoReadoutText';

/**
 * One light and one dark line side by side, each a single screen pixel, on every photo pixel edge in view. A light
 * line alone vanished on a white product shot and a dark one vanishes in shadow; the pair shows on both.
 */
export function drawPixelGridLines(
  context: CanvasRenderingContext2D,
  document: { readonly width: number; readonly height: number },
  { zoom, panX, panY }: Viewport,
  canvasSize: CanvasSize,
): void {
  if (zoom < PIXEL_GRID_MIN_ZOOM) return;
  const dpr = canvasSize.dpr > 0 ? canvasSize.dpr : 1;
  const hair = 1 / dpr;
  const left = Math.max(0, panX);
  const top = Math.max(0, panY);
  const right = Math.min(canvasSize.width, panX + document.width * zoom);
  const bottom = Math.min(canvasSize.height, panY + document.height * zoom);
  if (left >= right || top >= bottom) return;

  const firstX = Math.max(0, Math.floor(-panX / zoom));
  const lastX = Math.min(document.width, Math.ceil((canvasSize.width - panX) / zoom));
  const firstY = Math.max(0, Math.floor(-panY / zoom));
  const lastY = Math.min(document.height, Math.ceil((canvasSize.height - panY) / zoom));
  // Faint where it first shows and stronger as the pixels grow, so it comes in with the zoom and never pops.
  const alpha = 0.1 + 0.2 * Math.min(1, (zoom - PIXEL_GRID_MIN_ZOOM) / 16);

  context.setLineDash([]);
  context.lineWidth = hair;
  for (const [ink, offset] of [['255,255,255', -hair / 2], ['0,0,0', hair / 2]] as const) {
    context.strokeStyle = `rgba(${ink},${alpha.toString()})`;
    context.beginPath();
    for (let x = firstX; x <= lastX; x += 1) {
      const at = Math.round((panX + x * zoom) * dpr) / dpr + offset;
      context.moveTo(at, top);
      context.lineTo(at, bottom);
    }
    for (let y = firstY; y <= lastY; y += 1) {
      const at = Math.round((panY + y * zoom) * dpr) / dpr + offset;
      context.moveTo(left, at);
      context.lineTo(right, at);
    }
    context.stroke();
  }
}
