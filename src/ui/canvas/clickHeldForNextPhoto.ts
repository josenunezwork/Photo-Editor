import { flushSync } from 'react-dom';

import { isCanvasToolTarget } from '@/ui/canvas/hooks/useCanvasPointerBoundary';

/** A press that strays farther is a stroke. */
const CLICK_SLOP_PX = 4;
const FOLLOWED = ['pointermove', 'pointerup', 'pointercancel'] as const;

export interface HeldClick {
  /** Takes the browser's own click, which ends the press. False for a stroke and for the second of a double-click. */
  readonly end: (click: MouseEvent) => boolean;
  /** Makes the click on the photo, where it was pressed. False when it became a stroke, or something else lies there now. */
  readonly press: () => boolean;
}

/** Whether the picture of the photo on its way is drawn. Until then a person sees, and clicks on, the photo that leaves. */
export const arrivingPhotoShows = (): boolean =>
  [...document.querySelectorAll<HTMLElement>('[data-arriving-photo="tab"]')].at(-1)?.style.opacity === '1';

/** What one event changed is on the screen before the next one, as between a hand's own press and lift. */
const settle = (): void => { flushSync(() => { /* Only what waits. */ }); };

/**
 * Keeps a click as the browser's own events until the photo it is meant for can take it. If the button is still down by then,
 * the press begins late and the rest of it reaches the photo by itself.
 */
export function holdClick(down: PointerEvent): HeldClick | null {
  if (down.pointerType !== 'mouse' || down.button !== 0 || down.ctrlKey) return null;
  const events: MouseEvent[] = [down];
  let isStroke = false;
  const stop = () => { for (const name of FOLLOWED) window.removeEventListener(name, follow, true); };
  const follow = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    isStroke ||= event.type === 'pointercancel' || Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > CLICK_SLOP_PX;
    if (event.type === 'pointermove') return;
    events.push(event);
    stop();
  };
  for (const name of FOLLOWED) window.addEventListener(name, follow, true);
  return {
    end: (click) => {
      events.push(click);
      return !isStroke && click.detail === 1;
    },
    press: () => {
      stop();
      const target = document.elementFromPoint(down.clientX, down.clientY);
      const workspace = document.getElementById('canvas-workspace');
      if (isStroke || !target || !workspace || !isCanvasToolTarget({ target, currentTarget: workspace })) return false;
      settle();
      for (const event of events) {
        target.dispatchEvent(event instanceof PointerEvent ? new PointerEvent(event.type, event) : new MouseEvent(event.type, event));
        settle();
      }
      return true;
    },
  };
}
