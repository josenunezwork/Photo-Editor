import { useEffect, useState, useSyncExternalStore } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { generalImageConnection } from './generalImageConnection';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';

export function GeneralImageConnectionStatus({ working, onConnected, active = true }: Readonly<{ working: boolean; onConnected: () => void; active?: boolean }>) {
  const state = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [connecting, setConnecting] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [copyOutcome, setCopyOutcome] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (!active) return;
    void generalImageConnection.discover();
    const refresh = () => { if (!document.hidden) void generalImageConnection.discover(); };
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 15_000);
    return () => { window.removeEventListener('focus', refresh); window.clearInterval(timer); };
  }, [active]);
  const phase = working ? 'working' : state.phase;
  return <div data-engine-connection={phase} className="grid gap-1 px-3 py-1 text-[11px] leading-4 text-secondary">
    <p role="status" className="flex items-center gap-1.5"><span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${phase === 'connected' || phase === 'working' ? 'bg-ask' : 'bg-muted'}`} />
      {state.worker?.workerId === 'replay-engine' ? COPY.replay : phase === 'capacity' ? COPY.capacity : phase === 'working' ? COPY.working : phase === 'connected' ? COPY.connected : phase === 'found' ? COPY.found : phase === 'checking' ? COPY.checking : COPY.absent}</p>
    {phase === 'found' ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={connecting} onClick={() => {
      setConnecting(true);
      void generalImageConnection.connect().then(() => { if (generalImageConnection.get().phase === 'connected') onConnected(); }).finally(() => setConnecting(false));
    }}>{COPY.connect}</button> : null}
    {phase === 'absent' ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} aria-expanded={setupOpen} onClick={() => setSetupOpen(open => !open)}>{COPY.showSetup}</button> : null}
    {phase === 'absent' && setupOpen ? <><p>{COPY.setup}</p><button type="button" aria-label={COPY.copy} className="focus-ring flex w-fit items-center gap-2 rounded border border-border bg-input px-2 py-1 font-mono text-primary" onClick={() => {
      void navigator.clipboard.writeText(COPY.command).then(() => setCopyOutcome('copied'), () => setCopyOutcome('failed'));
    }}><code>{COPY.command}</code>{copyOutcome === 'copied' ? <span className="font-sans text-secondary">{COPY.copied}</span> : null}</button></> : null}
    {copyOutcome === 'failed' && phase === 'absent' && setupOpen ? <p role="status">{COPY.copyFailed}</p> : null}
  </div>;
}
