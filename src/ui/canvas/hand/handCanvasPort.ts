import type { HandCanvasPort } from './handCanvas';

let offered: (() => HandCanvasPort | null) | null = null;

/** The canvas offers itself to whoever plays strokes for a program; it stops when the canvas goes. */
export function offerHandCanvas(port: () => HandCanvasPort | null): () => void {
  offered = port;
  return () => { if (offered === port) offered = null; };
}

/** The canvas of the open photo, or null when there is none or its graphics are gone. */
export const handCanvasPort = (): HandCanvasPort | null => offered?.() ?? null;
