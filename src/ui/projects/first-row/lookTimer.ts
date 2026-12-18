/** How long one result's full-size picture has been on screen. The caller decides what counts as on screen. */
export interface LookTimer {
  /** A result's full-size picture is on screen. Another result's time is dropped; the same result keeps its time. */
  show(ordinal: number): void;
  pause(): void;
  /** Starts the clock again only when a result is shown. */
  resume(): void;
  /** The person left the result: its time so far, or null when nothing was shown. */
  leave(): { readonly ordinal: number; readonly shownMs: number } | null;
}

export function createLookTimer(now: () => number): LookTimer {
  let ordinal: number | null = null;
  let banked = 0;
  let since: number | null = null;
  const stop = () => {
    if (since !== null) banked += Math.max(0, now() - since);
    since = null;
  };
  return {
    show(next) {
      if (ordinal === next) {
        if (since === null) since = now();
        return;
      }
      ordinal = next;
      banked = 0;
      since = now();
    },
    pause: stop,
    resume() {
      if (ordinal !== null && since === null) since = now();
    },
    leave() {
      if (ordinal === null) return null;
      stop();
      const out = { ordinal, shownMs: banked };
      ordinal = null;
      banked = 0;
      return out;
    },
  };
}
