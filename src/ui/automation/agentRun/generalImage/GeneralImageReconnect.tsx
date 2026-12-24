import { useCallback, useEffect, useRef, useState } from 'react';
import { generalImageConnection, type EngineConnection } from './generalImageConnection';
import { EngineDoorSeat } from './engineDoorSeat';

export function useGeneralImageReconnect() {
  const pending = useRef(false);
  const mounted = useRef(false);
  const [reconnecting, setReconnecting] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function reconnect(onConnected: () => void) {
    if (pending.current) return;
    pending.current = true;
    setReconnecting(true);
    try {
      await generalImageConnection.reconnect();
      if (mounted.current && generalImageConnection.get().phase === 'connected') onConnected();
    } finally {
      pending.current = false;
      if (mounted.current) setReconnecting(false);
    }
  }

  return { reconnect, reconnecting };
}

/**
 * A lost pairing, drawn as the engine door: the door picks the one fix for the engine's state (Copy Start Command when
 * it is off, Reconnect once it is back) and Reconnect stays the caller's own press, which rebinds its form.
 * `quiet`: the reply beside it already has the view's one filled button.
 */
export function GeneralImageReconnect({ phase, reconnecting, disabled, quiet, focusWhenShown = false, onReconnect }: Readonly<{ phase: EngineConnection['phase']; reconnecting: boolean; disabled?: boolean; quiet?: boolean; focusWhenShown?: boolean; onReconnect: () => void }>) {
  // The door's body loads on its own, after the task it stands in took focus as a whole. Focus on something around the
  // door moves on to its button when it lands; focus anywhere else, such as a box being typed in, stays.
  const focusFix = useCallback((status: HTMLElement | null) => {
    const active = document.activeElement;
    if (!focusWhenShown || !status || !active || active === document.body || !active.contains(status)) return;
    status.closest('[data-general-image-reconnect]')?.querySelector<HTMLElement>('button')?.focus();
  }, [focusWhenShown]);
  return <div className="grid gap-1" data-general-image-reconnect>
    <EngineDoorSeat statusRef={focusFix} phase={phase} quiet={quiet} reconnect={{ reconnecting, disabled, onReconnect }} />
  </div>;
}
