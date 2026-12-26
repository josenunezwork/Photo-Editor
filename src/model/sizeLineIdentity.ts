import type { Layer } from './Layer';

/** Prefix of the shaft vector shape that identifies a live Size line created by the Measure tool. */
export const SIZE_SHAFT_PREFIX = 'size-shaft-';

/** One look for every size line, kept for the next photo and in recorded steps so a product set matches. */
export interface SizeLineStyle {
  readonly ends: 'bars' | 'arrows' | 'dots';
  /** Dark lines on a light plate, or light lines on a dark plate. */
  readonly ink: 'dark' | 'light';
}

export const SIZE_LINE_STYLE_STORAGE_KEY = 'gimpshop:size-line-style:v1';
export const DEFAULT_SIZE_LINE_STYLE: SizeLineStyle = Object.freeze({ ends: 'bars', ink: 'dark' });

const styleListeners = new Set<(style: SizeLineStyle) => void>();

/** Whether a layer holds a Measure tool Size line rather than an ordinary vector shape or badge. */
export function isSizeLineShape(layer: Pick<Layer, 'vector'> | null | undefined): boolean {
  return Boolean(layer?.vector?.shapes.some((shape) => shape.id.startsWith(SIZE_SHAFT_PREFIX)));
}

/** Reads the saved size-line style from localStorage, falling back to dark bars. */
export function loadSizeLineStyle(): SizeLineStyle {
  try {
    const stored = JSON.parse(globalThis.localStorage?.getItem(SIZE_LINE_STYLE_STORAGE_KEY) ?? 'null') as Partial<SizeLineStyle> | null;
    return {
      ends: stored?.ends === 'arrows' || stored?.ends === 'dots' ? stored.ends : 'bars',
      ink: stored?.ink === 'light' ? 'light' : 'dark',
    };
  } catch {
    return DEFAULT_SIZE_LINE_STYLE;
  }
}

/** Persists the size-line style for future photos and notifies Measure if it is loaded. */
export function saveSizeLineStyle(style: SizeLineStyle): void {
  try {
    globalThis.localStorage?.setItem(SIZE_LINE_STYLE_STORAGE_KEY, JSON.stringify(style));
  } catch {
    /* A full or closed storage keeps the look for this visit only. */
  }
  for (const listener of styleListeners) listener(style);
}

/** Subscribes to persisted size-line style updates (used by `measureStore` without pulling Measure into start-up). */
export function onSizeLineStyleSaved(listener: (style: SizeLineStyle) => void): () => void {
  styleListeners.add(listener);
  return () => { styleListeners.delete(listener); };
}

/** Shortest Euclidean distance from point `p` to line segment `a`–`b`. */
export function pointToSegmentDistance(
  p: { readonly x: number; readonly y: number },
  a: { readonly x: number; readonly y: number },
  b: { readonly x: number; readonly y: number },
): number {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}
