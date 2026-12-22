export interface OncePerFrame {
  /** Applies at once when nothing has been applied this frame; otherwise the newest call waits for the next frame. */
  run(apply: () => void): void;
  /** Applies a waiting call now, so a release ends on the pointer's last position. */
  flush(): void;
  /** Forgets a waiting call. */
  drop(): void;
}

/**
 * Two fingers send two pointer events per frame, and some browsers send a mouse's moves faster than they draw.
 * Each view change re-renders the canvas, so only the first and the newest of a frame are worth applying.
 */
export function createOncePerFrame(): OncePerFrame {
  let frame: number | null = null;
  let waiting: (() => void) | null = null;
  const flush = () => {
    const apply = waiting;
    waiting = null;
    apply?.();
  };
  const arm = () => {
    frame = window.requestAnimationFrame(() => {
      frame = null;
      if (!waiting) return;
      arm();
      flush();
    });
  };
  return {
    run(apply) {
      if (frame !== null) { waiting = apply; return; }
      arm();
      apply();
    },
    flush,
    drop() { waiting = null; },
  };
}
