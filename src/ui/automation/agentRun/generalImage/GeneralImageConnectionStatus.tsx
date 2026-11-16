import { useEffect, useState, useSyncExternalStore } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { generalImageConnection } from './generalImageConnection';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';

export function GeneralImageConnectionStatus({ working, onConnected, active = true, setupRequest = 0 }: Readonly<{ working: boolean; onConnected: () => void; active?: boolean; setupRequest?: number }>) {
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
  useEffect(() => { if (setupRequest > 0) setSetupOpen(true); }, [setupRequest]);
  const modelMissing = state.phase === 'connected' && state.worker !== null && !state.worker.providerReady;
  const phase = state.phase === 'interrupted' ? 'interrupted' : modelMissing ? 'model-missing' : working ? 'working' : state.phase;
  return <div data-engine-connection={phase} className="grid gap-1 px-3 py-1 text-[11px] leading-4 text-secondary">
    <p role="status" className="flex items-center gap-1.5"><span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${phase === 'connected' || phase === 'working' ? 'bg-ask' : 'bg-muted'}`} />
      {phase === 'model-missing' ? COPY.modelMissing : phase === 'interrupted' ? COPY.interrupted : phase === 'working' ? COPY.working : phase === 'connected' ? COPY.connected : phase === 'found' ? COPY.found : phase === 'checking' ? COPY.checking : COPY.absent}</p>
    {phase === 'found' ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={connecting} onClick={() => {
      setConnecting(true);
      void generalImageConnection.connect().then(() => { if (generalImageConnection.get().phase === 'connected') onConnected(); }).finally(() => setConnecting(false));
    }}>{COPY.connect}</button> : null}
    {phase === 'absent' || phase === 'model-missing' ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} aria-expanded={setupOpen} onClick={() => setSetupOpen(open => !open)}>{COPY.showSetup}</button> : null}
    {phase === 'model-missing' ? <p>{COPY.providerSetup}</p> : null}
    {((phase === 'absent' || phase === 'model-missing') && setupOpen) ? <div className="grid gap-2 rounded border border-border bg-panel-raised p-2" data-engine-setup="true">
      <p>{COPY.setup}</p><p>{COPY.prerequisites}</p>{COPY.repositoryLocation ? <p>{COPY.repositoryLocation}</p> : null}
      <CopyCommand command={COPY.command} label={COPY.copy} onOutcome={setCopyOutcome} />
      <p>{COPY.doctor}</p><CopyCommand command={COPY.doctorCommand} label={COPY.copyDoctor} onOutcome={setCopyOutcome} />
      {copyOutcome === 'copied' ? <p role="status">{COPY.copied}</p> : null}
      {copyOutcome === 'failed' ? <p role="status">{COPY.copyFailed}</p> : null}
    </div> : null}
    {setupOpen || phase === 'model-missing' || phase === 'interrupted' ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => void generalImageConnection.discover()}>{COPY.checkAgain}</button> : null}
  </div>;
}

function CopyCommand({ command, label, onOutcome }: Readonly<{ command: string; label: string; onOutcome: (outcome: 'copied' | 'failed') => void }>) {
  return <div className="grid gap-1"><code className="break-words whitespace-pre-wrap text-primary">{command}</code>
    <button type="button" aria-label={label} className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => {
      void navigator.clipboard.writeText(command).then(() => onOutcome('copied'), () => onOutcome('failed'));
    }}>{label}</button></div>;
}
