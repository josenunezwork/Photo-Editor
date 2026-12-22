import { useCallback, useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';

import { BEFORE_HOLD_MS } from '@/ui/primitives/beforeCompare';

/**
 * Before's one press rule for a button: a click stays until the next click, a press of BEFORE_HOLD_MS or more ends on
 * release. Space and Enter do the same as the pointer.
 */
export function useBeforePress({ showing, onChange }: Readonly<{ showing: boolean; onChange: (showing: boolean) => void }>) {
  const press = useRef<{ readonly at: number; readonly wasShowing: boolean } | null>(null);
  const begin = () => {
    if (press.current) return;
    press.current = { at: performance.now(), wasShowing: showing };
    if (!showing) onChange(true);
  };
  const end = (cancelled = false) => {
    const current = press.current;
    press.current = null;
    if (current && (current.wasShowing || cancelled || performance.now() - current.at >= BEFORE_HOLD_MS)) onChange(false);
  };
  const isPressKey = (event: KeyboardEvent) => event.key === ' ' || event.key === 'Enter';
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button > 0) return;
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* A synthetic pointer has no capture; release still ends the press. */ }
      begin();
    },
    onPointerUp: () => end(),
    onPointerCancel: () => end(true),
    onLostPointerCapture: () => end(true),
    onBlur: () => end(true),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (!isPressKey(event)) return;
      event.preventDefault();
      if (!event.repeat) begin();
    },
    onKeyUp: (event: KeyboardEvent<HTMLElement>) => {
      if (!isPressKey(event)) return;
      event.preventDefault();
      end();
    },
    // Only a click with no pointer or key behind it (a screen reader's activation); the others were handled above.
    onClick: (event: MouseEvent<HTMLElement>) => { if (event.detail === 0 && !press.current) onChange(!showing); },
  };
}

/**
 * The same rule for a view whose B key switches Before and After: a tap stays, a held key goes back on release.
 * Call the returned function on the first keydown that shows Before, with what puts the earlier view back.
 */
export function useBeforeKeyPeek(): (restore: (() => void) | null) => void {
  const peek = useRef<{ readonly at: number; readonly restore: () => void } | null>(null);
  useEffect(() => {
    const release = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'b') return;
      const current = peek.current;
      peek.current = null;
      if (current && performance.now() - current.at >= BEFORE_HOLD_MS) current.restore();
    };
    const leave = () => { const current = peek.current; peek.current = null; current?.restore(); };
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', leave);
    return () => { window.removeEventListener('keyup', release, true); window.removeEventListener('blur', leave); };
  }, []);
  return useCallback(restore => { peek.current = restore ? { at: performance.now(), restore } : null; }, []);
}
