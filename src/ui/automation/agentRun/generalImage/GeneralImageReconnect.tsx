import { useEffect, useRef, useState } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { generalImageConnection } from './generalImageConnection';
import { GENERAL_IMAGE_SETUP_COPY as COPY } from './generalImageSetupCopy';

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
      await generalImageConnection.connect();
      if (mounted.current && generalImageConnection.get().phase === 'connected') onConnected();
    } finally {
      pending.current = false;
      if (mounted.current) setReconnecting(false);
    }
  }

  return { reconnect, reconnecting };
}

export function GeneralImageReconnect({ reconnecting, disabled, onReconnect }: Readonly<{ reconnecting: boolean; disabled?: boolean; onReconnect: () => void }>) {
  return <div className="grid gap-1" data-general-image-reconnect>
    <p role="status" className="text-[12px] leading-5 text-primary">
      {reconnecting ? COPY.engineReconnecting : COPY.engineDisconnected}
    </p>
    <button type="button" className={`${ASK_CONTROL_CLASS} w-fit aria-disabled:opacity-60`} aria-disabled={reconnecting || disabled || undefined}
      onClick={() => { if (!reconnecting && !disabled) onReconnect(); }}>{COPY.engineReconnect}</button>
    <p className="break-words text-[11px] leading-4 text-secondary">
      {COPY.engineRestart.before}<code className="whitespace-nowrap rounded bg-panel-raised px-1 font-mono text-primary">{COPY.engineStart.command}</code>{COPY.engineRestart.after}
    </p>
  </div>;
}
