import type { CanvasSeatRect } from '@/lib/shell/canvasFitInsets';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { boxesOverlap, pointerZone } from './handleClearance';

/** The floating controls that step aside for a handle. The bottom-centre seat spans the row, so its bar is measured instead. */
const YIELDING_CHROME = '[data-canvas-bottom-controls="true"], [data-canvas-notification-seat], [data-automation-jobs-launcher], [data-contextual-action-seat] > *, [data-instant-effect-pill], [data-selection-hud], [data-crop-bar]';
/** Holds Crop's Apply and Cancel, so it steps aside only under a drag: a box at rest behind it must not lock them. */
const YIELDS_TO_A_DRAG = '[data-crop-bar]';
/** Kept in full, since they carry messages and Ask's Keep and Discard; the size readout still stays clear of them. */
const FIXED_CHROME = '[data-editor-notice-seat] > *, [data-ask-draft-bar]';
/** Seats move and mount without an overlay repaint, so a resting frame looks again this often. */
const RECHECK_MS = 250;

/** `motion.css` fades on this and gives the pointer to the canvas beneath. "false" stays on so the return fades too. */
export const HANDLE_YIELD_ATTRIBUTE = 'data-yield-handle';

export interface HandleClaim {
  /** Grab zones in canvas CSS pixels. */
  readonly zones: readonly CanvasSeatRect[];
  /** The pointer while a drag runs, in canvas CSS pixels; null at rest. */
  readonly drag: LocalPoint | null;
}

/**
 * A control the person is using keeps its place until they leave it. Otherwise
 * Zoom In could bring a handle under the bar and the next click would land on
 * the canvas and start a drag.
 */
function inUse(element: HTMLElement): boolean {
  return element.matches(':hover, :focus-visible') || element.querySelector(':focus-visible, [data-notification-center-open]') !== null;
}

export interface HandleChromeYield {
  /** Applies the claim and returns every floating control's box, in canvas CSS pixels. */
  sync: (surface: HTMLElement, claim: HandleClaim | null, now: number) => readonly CanvasSeatRect[];
  /** Re-reads the seats for a frame that is not repainting. True when they moved, so the readout must be placed again. */
  recheck: (surface: HTMLElement, now: number) => boolean;
  dispose: () => void;
}

export function createHandleChromeYield(): HandleChromeYield {
  const marked = new Set<HTMLElement>();
  let live: HandleClaim | null = null;
  let checkedAt = 0;
  let seatKey = '';

  const release = (element: HTMLElement) => {
    element.setAttribute(HANDLE_YIELD_ATTRIBUTE, 'false');
    marked.delete(element);
  };

  const sync = (surface: HTMLElement, claim: HandleClaim | null, now: number): readonly CanvasSeatRect[] => {
    live = claim;
    checkedAt = now;
    // Behind Projects the canvas is inert but keeps its box, and Projects shares the Activity launcher.
    if (!claim || surface.closest('[inert]')) {
      seatKey = '';
      marked.forEach(release);
      return [];
    }
    const origin = surface.getBoundingClientRect();
    const boxOf = (element: HTMLElement): CanvasSeatRect => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left: left - origin.left, right: right - origin.left, top: top - origin.top, bottom: bottom - origin.top };
    };
    const shown = ({ left, right, top, bottom }: CanvasSeatRect) => right > left && bottom > top;
    const claimed = claim.drag ? [...claim.zones, pointerZone(claim.drag)] : claim.zones;
    const page = globalThis.document;
    const seats: CanvasSeatRect[] = [];
    // Every read comes before the first write, so one pass costs one layout.
    const plan = [...page.querySelectorAll<HTMLElement>(YIELDING_CHROME)].map((element) => {
      const box = boxOf(element);
      const covers = shown(box) && claimed.some((zone) => boxesOverlap(box, zone));
      if (shown(box)) seats.push(box);
      return { element, yields: covers && (claim.drag !== null || !element.matches(YIELDS_TO_A_DRAG) && (marked.has(element) || !inUse(element))) };
    });
    for (const element of page.querySelectorAll<HTMLElement>(FIXED_CHROME)) {
      const box = boxOf(element);
      if (shown(box)) seats.push(box);
    }
    for (const element of marked) if (!element.isConnected) marked.delete(element);
    for (const { element, yields } of plan) {
      if (yields && !marked.has(element)) {
        element.setAttribute(HANDLE_YIELD_ATTRIBUTE, 'true');
        marked.add(element);
      } else if (!yields && marked.has(element)) release(element);
    }
    seatKey = seats.map(({ left, right, top, bottom }) => [left, right, top, bottom].map(Math.round).join()).join(';');
    return seats;
  };

  return {
    sync,
    recheck: (surface, now) => {
      if (!live || now - checkedAt < RECHECK_MS) return false;
      const before = seatKey;
      sync(surface, live, now);
      return seatKey !== before;
    },
    dispose: () => {
      live = null;
      marked.forEach(release);
    },
  };
}
