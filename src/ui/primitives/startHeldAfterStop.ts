import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** A press aimed at Stop that lands after the job ended comes within this long of the swap. */
export const START_HELD_AFTER_STOP_MS = 700;

/**
 * True for a short while after a job's Stop (or Pause) goes away, so a late press on it cannot start work through the
 * control that arrived. It covers the pointer and the keyboard. It is the second guard: a starting control also keeps
 * out of the seat Stop had. Layout effect, so no press lands between the swap and the hold.
 */
export function useStartHeldAfterStop(stoppable: boolean): boolean {
  const was = useRef(stoppable);
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    if (was.current !== stoppable) setHeld(!stoppable);
    was.current = stoppable;
  }, [stoppable]);
  useEffect(() => {
    if (!held) return undefined;
    const timer = window.setTimeout(setHeld, START_HELD_AFTER_STOP_MS, false);
    return () => { window.clearTimeout(timer); };
  }, [held]);
  return held;
}
