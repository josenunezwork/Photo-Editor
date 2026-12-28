import type { Compositor } from '@/engine/Compositor';
import type { AskSpotCanvasPort } from './askMarkedSpotCanvas';

/** What a click on the photo lends to Ask: enough to look for the whole thing under it. */
export interface AskClickCanvasPort extends AskSpotCanvasPort {
  readonly renderer: Compositor;
  /** After a look at the photo, which uses the canvas's own GPU. */
  readonly redraw: () => void;
}

type MarkPoint = (point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null) => void;
let current: MarkPoint | null = null;

export function askSpotPointActive(): boolean {
  return current !== null;
}

/** The canvas consumes these clicks without starting a Healing Brush stroke. */
export function markAskSpot(point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null): boolean {
  if (!current) return false;
  current(point, port);
  return true;
}

export function bindAskSpotPoint(mark: MarkPoint): (() => boolean) | null {
  if (current) return null;
  current = mark;
  return () => {
    if (current !== mark) return false;
    current = null;
    return true;
  };
}
