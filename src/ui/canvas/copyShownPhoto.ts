import type { MutableRefObject, RefObject } from 'react';

/** The photo as the canvas shows it now, at screen resolution. Null when the canvas cannot draw. */
export function copyShownPhoto(canvasRef: RefObject<HTMLCanvasElement>, dirtyRef: MutableRefObject<boolean>, draw: ((nowMs: number) => void) | null): HTMLCanvasElement | null {
  const canvas = canvasRef.current;
  if (!canvas || !draw) return null;
  // The drawing buffer is empty once a frame has been shown, so draw and copy in one turn. A lost display leaves it dirty.
  dirtyRef.current = true;
  draw(performance.now());
  if (dirtyRef.current) return null;
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.getContext('2d')?.drawImage(canvas, 0, 0);
  return copy;
}
