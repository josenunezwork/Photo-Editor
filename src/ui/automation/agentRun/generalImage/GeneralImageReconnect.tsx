import { useEffect, useRef, useState } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { generalImageConnection, type EngineConnection } from './generalImageConnection';
import { ENGINE_CONNECTION_COPY, ENGINE_RECHECK_AFTER_COPY_MS, ENGINE_RECHECK_DEBOUNCE_MS, engineHostMismatch } from './generalImageConnectionCopy';
import { EngineCopyCommand } from './EngineCopyCommand';
import { EngineSignal, type EngineConnectionTone } from './EngineSignal';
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

/**
 * After a restart command is copied, look for the engine once a moment later and again whenever the window regains
 * focus, so an engine restarted in Terminal shows up without a click. Discovery only: pairing stays behind the
 * person's own Reconnect press, because discovery never acquires a credential (generalImageConnection.connect).
 */
function useRecheckAfterCopy(phase: EngineConnection['phase']) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | null>(null);
  const last = useRef(Number.NEGATIVE_INFINITY);
  const recheck = () => {
    const now = Date.now();
    if (now - last.current < ENGINE_RECHECK_DEBOUNCE_MS) return;
    last.current = now;
    void generalImageConnection.discover();
  };
  const recheckRef = useRef(recheck);
  recheckRef.current = recheck;
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  useEffect(() => {
    if (!armed || phase === 'connected') return;
    const refresh = () => { if (!document.hidden) recheckRef.current(); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [armed, phase]);
  return (outcome: 'copied' | 'failed') => {
    if (outcome !== 'copied') return;
    setArmed(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { timer.current = null; recheckRef.current(); }, ENGINE_RECHECK_AFTER_COPY_MS);
  };
}

export function GeneralImageReconnect({ phase, reconnecting, disabled, onReconnect }: Readonly<{ phase: EngineConnection['phase']; reconnecting: boolean; disabled?: boolean; onReconnect: () => void }>) {
  const appEngine = usesAppEngineSetup();
  const blocked = phase === 'origin-refused';
  const full = phase === 'capacity';
  const copied = useRecheckAfterCopy(phase);
  const status = appEngine ? COPY.engineDisconnected
    : blocked ? ENGINE_CONNECTION_COPY.originRefused : phase === 'proof-required' ? ENGINE_CONNECTION_COPY.proofRequired : full ? ENGINE_CONNECTION_COPY.capacity : COPY.engineDisconnected;
  const hostMismatch = appEngine ? null : phase === 'proof-required' || blocked ? engineHostMismatch() : null;
  // The header's signal, not a second mark: warning arcs while lost, arcs lighting in turn while reconnecting, and the
  // ready ping in the moment before a connected engine unmounts this block. A reachable engine that still needs the
  // Reconnect press keeps the warning: it is not ready for this window yet.
  const tone: EngineConnectionTone = reconnecting ? 'checking'
    : phase === 'connected' && generalImageConnection.get().needsReconnect !== true ? 'ready' : 'action';
  const restartCommand = <div data-general-image-reconnect-restart="true" className="text-[11px] leading-4 text-secondary"><EngineCopyCommand command={ENGINE_CONNECTION_COPY.command} label={ENGINE_CONNECTION_COPY.copyRestart} onOutcome={copied} /></div>;
  return <div className="grid gap-1" data-general-image-reconnect>
    <p role="status" className="flex items-start gap-1.5 text-[12px] leading-5 text-primary">
      <span className="inline-flex h-5 w-4 shrink-0 items-center justify-center"><EngineSignal tone={tone} live={tone === 'ready'} /></span>
      {reconnecting ? COPY.engineReconnecting : status}
    </p>
    {hostMismatch ? <p data-engine-host-mismatch="true" className="text-[11px] leading-4 text-secondary">{hostMismatch.sentence} <a className="focus-ring text-primary underline" href={hostMismatch.href}>{hostMismatch.linkText}</a>.</p> : null}
    {/* A refused address is fixed by the restart command, so the command and its Copy come before Reconnect. */}
    {blocked && !appEngine ? restartCommand : null}
    <button type="button" className={`${ASK_CONTROL_CLASS} w-fit gap-1.5 aria-disabled:opacity-60`} aria-disabled={reconnecting || disabled || undefined}
      data-general-image-reconnect-busy={reconnecting ? 'true' : undefined}
      onClick={() => { if (!reconnecting && !disabled) onReconnect(); }}>{reconnecting ? <BusyMark size={14} /> : null}{COPY.engineReconnect}</button>
    {appEngine ? <p className="break-words text-[11px] leading-4 text-secondary">{COPY.engineStartDesktop}</p>
      : blocked ? null
        : <div className="grid gap-1 text-[11px] leading-4 text-secondary">
          <p className="break-words">
            {full ? COPY.engineRestart.full : COPY.engineRestart.before}<code className="whitespace-nowrap rounded bg-panel-raised px-1 font-mono text-primary">{COPY.engineStart.command}</code>{COPY.engineRestart.after}
          </p>
          <EngineCopyCommand command={COPY.engineStart.command} label={ENGINE_CONNECTION_COPY.copy} onOutcome={copied} hideCommand />
        </div>}
  </div>;
}
