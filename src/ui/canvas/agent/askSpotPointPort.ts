import type { Compositor } from '@/engine/Compositor';
import type { AskSpotCanvasPort } from './askMarkedSpotCanvas';

/** What a click on the photo lends to Ask: enough to look for the whole thing under it. */
export interface AskClickCanvasPort extends AskSpotCanvasPort {
  readonly renderer: Compositor;
  /** After a look at the photo, which uses the canvas's own GPU. */
  readonly redraw: () => void;
}

type Point = Readonly<{ x: number; y: number }>;
/** A drag over the photo while Ask waits, in the photo's own pixels: `draw` shows it as it goes, on the canvas's own box; `end` takes it over, or null where it was broken off. */
export interface AskSpotStroke {
  readonly draw: (host: Element, points: readonly Point[]) => void;
  readonly end: (points: readonly Point[] | null, port: AskClickCanvasPort | null) => void;
}

/** Follows a press that is a click until it has left its start by 6 px of the screen. Whether it is a drag by now. */
export function followAskSpotPress(press: { readonly start: Point; dragged: boolean; readonly trail: Point[] }, onScreen: Point, onPhoto: Point): boolean {
  if (Math.hypot(onScreen.x - press.start.x, onScreen.y - press.start.y) > 6) press.dragged = true;
  press.trail.push(onPhoto);
  return press.dragged;
}

type MarkPoint = (point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null) => void;
let current: MarkPoint | null = null, stroke: AskSpotStroke | null = null;

export function askSpotPointActive(): boolean {
  return current !== null;
}

/** The canvas consumes these clicks without starting a Healing Brush stroke. */
export function markAskSpot(point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null): boolean {
  if (!current) return false;
  current(point, port);
  return true;
}

/** What takes a drag now; null where only clicks are waited for. */
export const askSpotStroke = (): AskSpotStroke | null => stroke;

export function bindAskSpotPoint(mark: MarkPoint, drag: AskSpotStroke | null = null): (() => boolean) | null {
  if (current) return null;
  current = mark;
  stroke = drag;
  return () => {
    if (current !== mark) return false;
    current = null;
    stroke = null;
    return true;
  };
}
