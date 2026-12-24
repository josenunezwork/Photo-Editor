/**
 * The clock for a light fading on the photo (a snap that caught, a selection that arrived), so a painter can pulse a
 * mark without touching CanvasView. The overlay loop is the only clock: a pulse adds no timer and no frame request.
 *
 * Levels fall in a straight line; a painter that wants a curve applies it to the level it reads. While any pulse runs
 * the whole overlay repaints every frame, so pulse for something that landed, never on every pointer move or frame.
 */
import { MOTION_MS } from '@/ui/primitives/motion';

interface Pulse {
  readonly ms: number;
  /** Null until a frame has seen it, so a pulse started just before slow work still shows from its first light. */
  startedAt: number | null;
}

const pulses = new Map<string, Pulse>();
let frameAt = 0;
let motionStill = false;
let repaints = 0;

/** Called once per overlay frame, before anything reads a level. `still` is reduce motion: every pulse is over at once. */
export function beginOverlayFrame(nowMs: number, still: boolean): void {
  frameAt = nowMs;
  motionStill = still;
  if (still) {
    pulses.clear();
    return;
  }
  for (const [key, pulse] of pulses) {
    pulse.startedAt ??= nowMs;
    if (nowMs - pulse.startedAt >= pulse.ms) pulses.delete(key);
  }
}

/** Starts or restarts the pulse `key`. Its time runs from the next overlay frame. */
export function overlayPulse(key: string, ms: number = MOTION_MS.glow): void {
  if (!motionStill) pulses.set(key, { ms, startedAt: null });
}

/** 1 when the pulse starts, falling to 0 at its end; 0 for a key that is unknown or finished. */
export function overlayPulseLevel(key: string): number {
  const pulse = pulses.get(key);
  if (!pulse) return 0;
  return pulse.startedAt === null ? 1 : 1 - (frameAt - pulse.startedAt) / pulse.ms;
}

/** Paints the next frame once, for a mark that changed while the pointer stood still; it works under reduce motion too. */
export function overlayRepaint(): void {
  repaints -= 1;
}

/** For the overlay's repaint fence: the same number while no pulse runs, otherwise one that differs every frame. */
export function overlayMotionStep(): number {
  return pulses.size === 0 ? repaints : Math.max(1, frameAt);
}
