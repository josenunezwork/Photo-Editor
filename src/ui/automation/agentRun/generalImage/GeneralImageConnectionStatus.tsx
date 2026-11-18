import { useEffect, useState, useSyncExternalStore } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { generalImageConnection } from './generalImageConnection';
import { ENGINE_CONNECTION_COPY as COPY, ENGINE_CONNECTION_STATES, engineConnectionState, engineImageServiceOff } from './generalImageConnectionCopy';

export function GeneralImageConnectionStatus({ working, onConnected, active = true, setupRequest = 0, compact = false, methodAuthoring = false }: Readonly<{ working: boolean; onConnected?: () => void; active?: boolean; setupRequest?: number; compact?: boolean; methodAuthoring?: boolean }>) {
  const state = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [connecting, setConnecting] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [copyOutcome, setCopyOutcome] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (!active && !working) return;
    void generalImageConnection.discover();
  }, [active, working]);
  useEffect(() => {
    if ((!active && !working) || (state.phase !== 'connected' && state.phase !== 'interrupted')) return;
    const refresh = () => { if (!document.hidden) void generalImageConnection.discover(); };
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 15_000);
    return () => { window.removeEventListener('focus', refresh); window.clearInterval(timer); };
  }, [active, working, state.phase]);
  useEffect(() => { if (setupRequest > 0) setSetupOpen(true); }, [setupRequest]);
  const phase = engineConnectionState(state, working);
  const { sentence, next, live } = ENGINE_CONNECTION_STATES[phase];
  const status = methodAuthoring && connecting ? COPY.checking
    : methodAuthoring && phase === 'interrupted' ? COPY.connectionLost : sentence;
  const imageServiceOff = !methodAuthoring && engineImageServiceOff(state);
  const showSetup = next === 'setup' || imageServiceOff;
  return <div data-engine-connection={phase} className="grid gap-1 px-3 py-1 text-[11px] leading-4 text-secondary">
    <p role="status" className="flex min-w-0 items-center gap-1.5" aria-description={compact && imageServiceOff ? COPY.imageServiceOff : undefined}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'bg-ask' : 'bg-muted'}`} />
      <span className={compact ? 'truncate' : undefined} title={compact ? imageServiceOff ? `${status}. ${COPY.imageServiceOff}` : status : undefined}>{status}</span></p>
    {/* The task header carries only its status; Back to Ask returns to the full connection setup in More Options. */}
    {!compact ? <>
    {next === 'connect' ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={connecting} onClick={() => {
      setConnecting(true);
      void generalImageConnection.connect().then(() => { if (generalImageConnection.get().phase === 'connected') onConnected?.(); }).finally(() => setConnecting(false));
    }}>{COPY.connect}</button> : null}
    {showSetup ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} aria-expanded={setupOpen} onClick={() => { if (!setupOpen) void generalImageConnection.discover(); setSetupOpen(open => !open); }}>{COPY.showSetup}</button> : null}
    {imageServiceOff ? <p>{COPY.imageServiceOff}</p> : null}
    {phase === 'model-missing' ? <p>{COPY.providerSetup}</p> : null}
    {showSetup && setupOpen ? <div className="grid gap-2 rounded border border-border bg-panel-raised p-2" data-engine-setup="true">
      <p>{COPY.setup}</p><p>{COPY.prerequisites}</p>{COPY.repositoryLocation ? <p>{COPY.repositoryLocation}</p> : null}
      <CopyCommand command={COPY.command} label={COPY.copy} onOutcome={setCopyOutcome} />
      {!methodAuthoring ? <><p>{COPY.imageServiceSetup}</p>
        <p>{COPY.doctor}</p><CopyCommand command={COPY.doctorCommand} label={COPY.copyDoctor} onOutcome={setCopyOutcome} /></> : null}
      {copyOutcome === 'copied' ? <p role="status">{COPY.copied}</p> : null}
      {copyOutcome === 'failed' ? <p role="status">{COPY.copyFailed}</p> : null}
    </div> : null}
    {(showSetup && setupOpen) || phase === 'model-missing' || next === 'check' ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`}
      disabled={methodAuthoring && connecting} onClick={() => {
        if (methodAuthoring) setConnecting(true);
        void generalImageConnection.discover().finally(() => { if (methodAuthoring) setConnecting(false); });
      }}>{COPY.checkAgain}</button> : null}
    </> : null}
  </div>;
}

function CopyCommand({ command, label, onOutcome }: Readonly<{ command: string; label: string; onOutcome: (outcome: 'copied' | 'failed') => void }>) {
  return <div className="grid gap-1"><code className="break-words whitespace-pre-wrap text-primary">{command}</code>
    <button type="button" aria-label={label} className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => {
      void navigator.clipboard.writeText(command).then(() => onOutcome('copied'), () => onOutcome('failed'));
    }}>{label}</button></div>;
}
