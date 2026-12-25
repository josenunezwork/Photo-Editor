import type { CanvasSeatRect } from '@/lib/shell/canvasFitInsets';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { boxesOverlap, pointerZone, stepBeside } from './handleClearance';

/** The floating controls that step aside for a handle. The bottom-centre seat spans the row, so its bar is measured instead. */
const YIELDING_CHROME = '[data-canvas-bottom-controls="true"], [data-canvas-notification-seat], [data-automation-jobs-launcher], [data-contextual-action-seat] > *, [data-instant-effect-pill], [data-selection-hud], [data-crop-bar]';
/** A selection's own actions: faded and dead they are of no use, so they stand beside a handle and fade only where there is no room. */
const STEPS_BESIDE = '[data-contextual-action-seat] > *, [data-selection-hud]';
/** Holds Crop's Apply and Cancel, so it steps aside only under a drag: a box at rest behind it must not lock them. */
const YIELDS_TO_A_DRAG = '[data-crop-bar]';
/** Kept in full, since they carry messages and Ask's Keep and Discard; the size readout still stays clear of them. */
const FIXED_CHROME = '[data-editor-notice-seat] > *, [data-ask-draft-bar]';
/** Seats move and mount without an overlay repaint, so a resting frame looks again this often. */
const RECHECK_MS = 250;

/** `motion.css` fades and glides on this, and gives the pointer to the canvas beneath a faded bar. "false" stays on so the return fades too. */
export const HANDLE_YIELD_ATTRIBUTE = 'data-yield-handle';

export interface HandleClaim {
  /** Grab zones in canvas CSS pixels. */
  readonly zones: readonly CanvasSeatRect[];
  /** The pointer while a drag runs, in canvas CSS pixels; null at rest. */
  readonly drag: LocalPoint | null;
  /** The frame Crop starts with: it is up for as long as the tool is, so bars step beside its handles but nothing fades over them. */
  readonly resting?: boolean;
}

const HOME: LocalPoint = { x: 0, y: 0 };

/** Where a bar stands now, which on its way is not yet where it was sent. */
function shiftNow(element: HTMLElement): LocalPoint {
  const [x = 0, y = 0] = getComputedStyle(element).getPropertyValue('translate').split(' ').map((part) => Number.parseFloat(part) || 0);
  return { x, y };
}

function movedBy({ left, right, top, bottom }: CanvasSeatRect, { x, y }: LocalPoint): CanvasSeatRect {
  return { left: left + x, right: right + x, top: top + y, bottom: bottom + y };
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
  const beside = new Map<HTMLElement, LocalPoint>();
  let live: HandleClaim | null = null;
  let checkedAt = 0;
  let seatKey = '';

  const release = (element: HTMLElement) => {
    element.setAttribute(HANDLE_YIELD_ATTRIBUTE, 'false');
    marked.delete(element);
  };
  const send = (element: HTMLElement, to: LocalPoint) => {
    const { x, y } = beside.get(element) ?? HOME;
    if (x === to.x && y === to.y) return;
    if (to.x || to.y) beside.set(element, to);
    else beside.delete(element);
    // The mark carries the transition, so the bar glides.
    if (!marked.has(element)) element.setAttribute(HANDLE_YIELD_ATTRIBUTE, 'false');
    element.style.translate = to.x || to.y ? `${to.x.toString()}px ${to.y.toString()}px` : '';
  };
  const releaseAll = () => {
    marked.forEach(release);
    for (const element of beside.keys()) send(element, HOME);
  };

  const sync = (surface: HTMLElement, claim: HandleClaim | null, now: number): readonly CanvasSeatRect[] => {
    live = claim;
    checkedAt = now;
    // Behind Projects the canvas is inert but keeps its box, and Projects shares the Activity launcher.
    if (!claim || surface.closest('[inert]')) {
      seatKey = '';
      releaseAll();
      return [];
    }
    const origin = surface.getBoundingClientRect();
    const boxOf = (element: HTMLElement): CanvasSeatRect => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left: left - origin.left, right: right - origin.left, top: top - origin.top, bottom: bottom - origin.top };
    };
    const shown = ({ left, right, top, bottom }: CanvasSeatRect) => right > left && bottom > top;
    const zones = claim.resting ? [] : claim.zones;
    const claimed = claim.drag ? [...zones, pointerZone(claim.drag)] : zones;
    const page = globalThis.document;
    // Every read comes before the first write, so one pass costs one layout.
    const fixed = [...page.querySelectorAll<HTMLElement>(FIXED_CHROME)].map(boxOf).filter(shown);
    const chrome = [...page.querySelectorAll<HTMLElement>(YIELDING_CHROME)].map((element) => ({ element, box: boxOf(element) }));
    const canvas = { left: 0, right: origin.width, top: 0, bottom: origin.height };
    const plan = chrome.map(({ element, box }) => {
      const to = beside.get(element) ?? HOME;
      if (!claim.drag && shown(box) && element.matches(STEPS_BESIDE) && !inUse(element)) {
        const now = shiftNow(element);
        const home = movedBy(box, { x: -now.x, y: -now.y });
        const others = chrome.flatMap((other) => (other.element !== element && shown(other.box) ? [other.box] : []));
        const place = stepBeside(home, claim.zones, [...others, ...fixed], canvas);
        if (place) return { box: movedBy(home, place), element, to: place, yields: false };
      }
      const covers = shown(box) && claimed.some((zone) => boxesOverlap(box, zone));
      return { box, element, to, yields: covers && (claim.drag !== null || !element.matches(YIELDS_TO_A_DRAG) && (marked.has(element) || !inUse(element))) };
    });
    const seats = [...plan.map(({ box }) => box).filter(shown), ...fixed];
    for (const element of marked) if (!element.isConnected) marked.delete(element);
    for (const element of beside.keys()) if (!element.isConnected) beside.delete(element);
    for (const { element, to, yields } of plan) {
      send(element, to);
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
      releaseAll();
    },
  };
}
