import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** The seats a Keep is pressed on: the band's primary kinds and Ask's step kinds share these names. */
const KEEP_SEATS: ReadonlySet<string> = new Set(['keep-ready', 'look-through', 'stop-keep']);
const EXPORT_SEATS: ReadonlySet<string> = new Set(['export', 'export-changed']);

/** After this long under a still pointer the held Export goes live: a second click meant for Keep comes sooner. */
export const EXPORT_HELD_SETTLE_MS = 700;

/**
 * When a Keep ends, Export takes the seat Keep was in. If the pointer is still on those buttons then, a second click
 * meant for Keep would export: Export refuses clicks until the pointer has left the buttons once, or a short settle
 * has passed. A Keep seat seen since the pointer came in arms the hold, so the stages passed on the way (a need-you
 * line, no buttons) do not lose it. A keyboard or a pointer elsewhere sees no hold. Layout effect, so no click lands
 * between the swap and the hold. The band and project Ask both use it, so their Export holds the same way.
 */
export function useExportHeldUnderPointer(kind: string | undefined): { readonly held: boolean; readonly enter: () => void; readonly leave: () => void } {
  const inside = useRef(false);
  const armed = useRef(false);
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    if (kind !== undefined && KEEP_SEATS.has(kind)) { armed.current = true; return; }
    if (kind === undefined || !EXPORT_SEATS.has(kind)) return;
    setHeld(armed.current && inside.current);
    armed.current = false;
  }, [kind]);
  useEffect(() => {
    if (!held) return undefined;
    const timer = window.setTimeout(() => { setHeld(false); }, EXPORT_HELD_SETTLE_MS);
    return () => { window.clearTimeout(timer); };
  }, [held]);
  return {
    held,
    enter: () => { inside.current = true; },
    leave: () => { inside.current = false; armed.current = false; setHeld(false); },
  };
}
