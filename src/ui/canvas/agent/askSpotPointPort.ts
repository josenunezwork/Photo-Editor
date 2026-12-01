import type { AskSpotCanvasPort } from './askMarkedSpotCanvas';

type MarkPoint = (point: Readonly<{ x: number; y: number }>, port: AskSpotCanvasPort | null) => void;
let current: MarkPoint | null = null;

export function askSpotPointActive(): boolean {
  return current !== null;
}

/** The canvas consumes these clicks without starting a Healing Brush stroke. */
export function markAskSpot(point: Readonly<{ x: number; y: number }>, port: AskSpotCanvasPort | null): boolean {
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
