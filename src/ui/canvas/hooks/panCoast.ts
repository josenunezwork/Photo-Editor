/** The photo coasting on after a flicked Hand drag, until it slows to rest or a press catches it. */
import { viewportMayGlide } from '@/lib/shell/viewportGlide';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

export interface PanSample extends LocalPoint {
  /** The pointer event's own time, so a busy frame cannot make a slow drag read as a flick. */
  readonly at: number;
}

/** Only the end of the drag says how fast the hand let go. */
const FLICK_WINDOW_MS = 80;
/** A hand still this long before the release meant to put the photo down. */
const FLICK_REST_MS = 40;
/** Slower than this the photo stays where it was let go, so careful placing never drifts. */
const FLICK_MIN_SPEED = 0.3;
const FLICK_MAX_SPEED = 5;
/** Time for the speed to fall to a third. */
const COAST_DECAY_MS = 170;
/** What is left of the way when it stops: under a third of a pixel a frame, too slow to see. */
const COAST_END_PX = 2;

/** Adds the newest position and forgets those too old to matter. */
export function trackPan(trail: PanSample[], sample: PanSample): void {
  trail.push(sample);
  while (trail.length > 2 && sample.at - trail[0]!.at > FLICK_WINDOW_MS) trail.shift();
}

/** Screen px per ms at the release, or null when the drag was put down rather than flicked. */
export function flickVelocity(trail: readonly PanSample[], releasedAt: number): LocalPoint | null {
  const last = trail.at(-1);
  const first = last && trail.find(({ at }) => last.at - at <= FLICK_WINDOW_MS);
  if (!last || !first || last.at - first.at < 8 || releasedAt - last.at > FLICK_REST_MS) return null;
  const x = (last.x - first.x) / (last.at - first.at);
  const y = (last.y - first.y) / (last.at - first.at);
  const speed = Math.hypot(x, y);
  if (!(speed >= FLICK_MIN_SPEED)) return null;
  const held = Math.min(1, FLICK_MAX_SPEED / speed);
  return { x: x * held, y: y * held };
}

/**
 * Runs the coast from `startedAt`, the time of the drag's last move, so the photo never pauses at the release. `moveTo` gets the whole distance from the release and answers false when the view is no longer the
 * coast's to move. `takesPress` says whether the press that stops it should do nothing else.
 */
export function startPanCoast(
  velocity: LocalPoint,
  startedAt: number,
  moveTo: (distance: LocalPoint) => boolean,
  takesPress: (event: globalThis.PointerEvent) => boolean,
): () => void {
  if (!viewportMayGlide()) return () => undefined;
  const reach = Math.hypot(velocity.x, velocity.y) * COAST_DECAY_MS;
  let frame = 0;
  const stop = () => {
    window.cancelAnimationFrame(frame);
    window.removeEventListener('pointerdown', press, true);
  };
  function press(event: globalThis.PointerEvent) {
    stop();
    if (!takesPress(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  const tick = () => {
    const left = Math.exp(-(performance.now() - startedAt) / COAST_DECAY_MS);
    const travelled = COAST_DECAY_MS * (1 - left);
    if (!moveTo({ x: velocity.x * travelled, y: velocity.y * travelled }) || reach * left < COAST_END_PX) stop();
    else frame = window.requestAnimationFrame(tick);
  };
  window.addEventListener('pointerdown', press, true);
  frame = window.requestAnimationFrame(tick);
  return stop;
}
