/**
 * Counts WebGL draw calls on canvases inside the editor workspace, so the driver can tell
 * when the workspace has stopped repainting. Installed only by the driver (never in a
 * build without it); it wraps the draw entry points on the WebGL prototypes the same way
 * the speed bench does from its init script. Count and time only: it never reads pixels,
 * changes arguments or skips a call.
 */

/** The editor workspace root; draws on canvases outside it (thumbnails, previews, rulers) do not count. */
export const WORKSPACE_SELECTOR = '#canvas-workspace';
/** Smaller canvases inside the workspace are chrome (rulers, overlays), not the photo. */
export const MIN_WORKSPACE_CANVAS_EDGE = 200;

const DRAW_METHODS = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements'] as const;
/** Draw times kept for "draws in the last N ms"; older ones only add to the total. */
const RECENT_LIMIT = 4096;
const COUNTER_KEY = Symbol.for('gimpshop.driver.drawCounter');

export interface DrawCounter {
  /** Workspace draws since install, and the `performance.now()` of the last one. */
  read(): { readonly count: number; readonly lastAt: number | null };
  /** Workspace draws in the `windowMs` before `now`. */
  recent(windowMs: number, now: number): number;
}

interface DrawWindow {
  readonly performance: { now(): number };
  readonly WebGL2RenderingContext?: { readonly prototype: object };
  readonly WebGLRenderingContext?: { readonly prototype: object };
}

/** Whether a draw on this canvas is a draw of the editor workspace. */
export function isWorkspaceCanvas(canvas: unknown): boolean {
  if (typeof HTMLCanvasElement === 'undefined' || !(canvas instanceof HTMLCanvasElement)) return false;
  if (canvas.width < MIN_WORKSPACE_CANVAS_EDGE || canvas.height < MIN_WORKSPACE_CANVAS_EDGE) return false;
  return canvas.closest(WORKSPACE_SELECTOR) !== null;
}

function createCounter(now: () => number): DrawCounter & { note(): void } {
  let count = 0;
  let lastAt = null as number | null;
  const times: number[] = [];
  return {
    note() {
      const at = now();
      count += 1;
      lastAt = at;
      times.push(at);
      if (times.length > RECENT_LIMIT) times.splice(0, times.length - RECENT_LIMIT);
    },
    read: () => ({ count, lastAt }),
    recent(windowMs, at) {
      let n = 0;
      for (let i = times.length - 1; i >= 0 && at - times[i]! < windowMs; i -= 1) n += 1;
      return n;
    },
  };
}

/**
 * Wraps the WebGL draw calls of `win` once and returns the counter. A second call (StrictMode,
 * HMR) returns the counter already installed instead of wrapping again. Without WebGL (jsdom)
 * the counter stays at zero.
 */
export function installDrawCounter(win: DrawWindow): DrawCounter {
  const host = win as unknown as Record<symbol, DrawCounter | undefined>;
  const existing = host[COUNTER_KEY];
  if (existing) return existing;
  const counter = createCounter(() => win.performance.now());
  for (const ctor of [win.WebGL2RenderingContext, win.WebGLRenderingContext]) {
    if (!ctor) continue;
    const proto = ctor.prototype as Record<string, unknown>;
    for (const name of DRAW_METHODS) {
      const original = proto[name];
      if (typeof original !== 'function') continue;
      proto[name] = function wrappedDraw(this: { canvas?: unknown }, ...args: unknown[]): unknown {
        if (isWorkspaceCanvas(this.canvas)) counter.note();
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      };
    }
  }
  const published: DrawCounter = { read: counter.read, recent: counter.recent };
  Object.defineProperty(host, COUNTER_KEY, { value: published, configurable: true, enumerable: false, writable: false });
  return published;
}
