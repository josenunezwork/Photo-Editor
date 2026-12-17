import { useEffect, useRef, useState } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { generalImageConnection, type EngineConnection } from './generalImageConnection';
import { ENGINE_CONNECTION_COPY, engineHostMismatch } from './generalImageConnectionCopy';
import { GENERAL_IMAGE_SETUP_COPY as COPY, usesAppEngineSetup } from './generalImageSetupCopy';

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

export function GeneralImageReconnect({ phase, reconnecting, disabled, onReconnect }: Readonly<{ phase: EngineConnection['phase']; reconnecting: boolean; disabled?: boolean; onReconnect: () => void }>) {
  const appEngine = usesAppEngineSetup();
  const blocked = phase === 'origin-refused';
  const full = phase === 'capacity';
  const status = appEngine ? COPY.engineDisconnected
    : blocked ? ENGINE_CONNECTION_COPY.originRefused : phase === 'proof-required' ? ENGINE_CONNECTION_COPY.proofRequired : full ? ENGINE_CONNECTION_COPY.capacity : COPY.engineDisconnected;
  const hostMismatch = appEngine ? null : phase === 'proof-required' || blocked ? engineHostMismatch() : null;
  return <div className="grid gap-1" data-general-image-reconnect>
    <p role="status" className="text-[12px] leading-5 text-primary">
      {reconnecting ? COPY.engineReconnecting : status}
    </p>
    {hostMismatch ? <p data-engine-host-mismatch="true" className="text-[11px] leading-4 text-secondary">{hostMismatch.sentence} <a className="focus-ring text-primary underline" href={hostMismatch.href}>{hostMismatch.linkText}</a>.</p> : null}
    <button type="button" className={`${ASK_CONTROL_CLASS} w-fit aria-disabled:opacity-60`} aria-disabled={reconnecting || disabled || undefined}
      onClick={() => { if (!reconnecting && !disabled) onReconnect(); }}>{COPY.engineReconnect}</button>
    {appEngine ? <p className="break-words text-[11px] leading-4 text-secondary">{COPY.engineStartDesktop}</p>
      : blocked ? <code className="break-words whitespace-pre-wrap text-[11px] text-primary">{ENGINE_CONNECTION_COPY.command}</code> : <p className="break-words text-[11px] leading-4 text-secondary">
        {full ? COPY.engineRestart.full : COPY.engineRestart.before}<code className="whitespace-nowrap rounded bg-panel-raised px-1 font-mono text-primary">{COPY.engineStart.command}</code>{COPY.engineRestart.after}
      </p>}
  </div>;
}
