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

/**
 * 'held' for the same short while after the control in one place takes another meaning (Keep becomes Undo, Stop becomes
 * Send), so a press aimed at the old one does nothing. `meaning` names what a press there would do, never a count or a
 * progress label, which would hold it again at every step; `null` is nothing there, and a gap shorter than the hold still
 * counts as one swap. The first meaning is not held, because nothing was swapped, unless `arrivedInPlace`: the control
 * was mounted where another one stood. Refuse with `busyRefusal`, never with native `disabled`, which drops focus.
 *
 * Only a new meaning that starts, sends, keeps, undoes, deletes or confirms is refused. One that stops, pauses, cancels
 * or closes answers at once: a late press there is harmless, and a deliberate Stop must never be lost.
 */
export function useHeldAfterSwap(meaning: string | null, arrivedInPlace = false): 'held' | false {
  const last = useRef<{ meaning: string | null; goneAt: number | null }>({ meaning, goneAt: null });
  const [held, setHeld] = useState<string | null>(arrivedInPlace ? meaning : null);
  useLayoutEffect(() => {
    const before = last.current;
    if (meaning === null) {
      if (before.meaning !== null) before.goneAt ??= Date.now();
      return;
    }
    const near = before.goneAt === null || Date.now() - before.goneAt < START_HELD_AFTER_STOP_MS;
    if (before.meaning !== null && before.meaning !== meaning) setHeld(near ? meaning : null);
    last.current = { meaning, goneAt: null };
  }, [meaning]);
  useEffect(() => {
    if (held === null) return undefined;
    const timer = window.setTimeout(setHeld, START_HELD_AFTER_STOP_MS, null);
    return () => { window.clearTimeout(timer); };
  }, [held]);
  return held !== null && held === meaning && 'held';
}
