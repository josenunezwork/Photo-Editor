import { useEffect, type RefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import type { HandCanvasPort } from './handCanvas';

let offered: (() => HandCanvasPort | null) | null = null;

/** The canvas offers itself to whoever plays strokes for a program; it stops when the canvas goes. */
export function offerHandCanvas(port: () => HandCanvasPort | null): () => void {
  offered = port;
  return () => { if (offered === port) offered = null; };
}

/** Offers the canvas for as long as it is there. */
export function useHandCanvasPort(compositor: RefObject<Compositor | null>, preview: HandCanvasPort['preview'], displayed: (owner: string, lease: string) => Promise<unknown>): void {
  useEffect(() => offerHandCanvas(() => compositor.current && {
    renderer: compositor.current, preview, awaitDisplayed: (owner, lease) => displayed(owner, lease).then(Boolean),
  }), [compositor, displayed, preview]);
}

/** The canvas of the open photo, or null when there is none or its graphics are gone. */
export const handCanvasPort = (): HandCanvasPort | null => offered?.() ?? null;
