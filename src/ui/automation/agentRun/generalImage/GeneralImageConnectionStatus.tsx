import { Suspense, lazy, useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Check, Copy, X } from 'lucide-react';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { generalImageConnection, generalImageSessionAddress } from './generalImageConnection';
import {
  ENGINE_CONNECTION_COPY as COPY, ENGINE_CONNECTION_STATES, ENGINE_FIX_COMMANDS, ENGINE_RECHECK_AFTER_COPY_MS, ENGINE_RECHECK_DEBOUNCE_MS, ENGINE_RECHECK_PHASES,
  engineConnectionState, engineHostMismatch, engineImageServiceOff, engineNewerModelSentence, engineProviderStateSentence, type EngineConnectionState,
} from './generalImageConnectionCopy';
import { GeneralImageWorkerCaps } from './GeneralImageWorkerCaps';
import { DESKTOP_ENGINE_COPY, desktopEngineStart, useDesktopEngine, type DesktopEngineView } from './desktopEngineStart';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { SANDBOX_COPY } from '@/ui/dialogs/accounts/sandboxCopy';

// The desktop Accounts dialog loads only when a person opens it from a desktop engine panel; the web never loads it.
const DesktopAccountsDialog = lazy(() => import('@/ui/dialogs/accounts/DesktopAccountsDialog'));

/** How long a Copy button shows its check after a successful copy. */
export const ENGINE_COPY_CONFIRM_MS = 2_000;

/** The status dot's three looks: the engine is ready, it needs the person to act, or it is being checked. */
export type EngineConnectionTone = 'ready' | 'action' | 'checking';
export function engineConnectionTone(phase: EngineConnectionState, methodUnavailable = false): EngineConnectionTone {
  if (phase === 'checking') return 'checking';
  if (methodUnavailable) return 'action';
  // A replay engine needs nothing from the person; it is a ready engine that answers from recordings.
  return ENGINE_CONNECTION_STATES[phase].live || phase === 'replay' ? 'ready' : 'action';
}

export interface GeneralImageConnectionStatusProps {
  readonly working?: boolean;
  readonly onConnected?: () => void;
  readonly active?: boolean;
  readonly setupRequest?: number;
  readonly compact?: boolean;
  readonly variant?: 'header' | 'inline' | 'project';
  readonly methodStatus?: 'checking' | 'unavailable';
  readonly onUseOnDevice?: () => void;
  readonly onDismiss?: () => void;
}

export function GeneralImageConnectionStatus({
  working = false, onConnected, active = true, setupRequest = 0, compact = false,
  variant = 'inline', methodStatus, onUseOnDevice, onDismiss,
}: GeneralImageConnectionStatusProps) {
  const state = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  // Null in a browser, so the web panel renders exactly as before.
  const desktopEngine = useDesktopEngine();
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [setupOpen, setSetupOpen] = useState(setupRequest > 0);
  const [checked, setChecked] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const setupId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const header = variant === 'header';
  const monitoring = header ? open : active || working;

  useEffect(() => {
    if (!header && monitoring) void generalImageConnection.discover();
  }, [active, header, monitoring, working]);
  useEffect(() => {
    if (!monitoring || (state.phase !== 'connected' && state.phase !== 'interrupted')) return;
    const refresh = () => { if (!document.hidden) void generalImageConnection.discover(); };
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 15_000);
    return () => { window.removeEventListener('focus', refresh); window.clearInterval(timer); };
  }, [monitoring, state.phase]);
  // Re-check an engine that isn't reachable or ready when the window regains focus, debounced, so a fix made in
  // Terminal shows up without pressing Check.
  const lastRecheck = useRef(Number.NEGATIVE_INFINITY);
  const recheckTimer = useRef<number | null>(null);
  const recheck = () => {
    const now = Date.now();
    if (now - lastRecheck.current < ENGINE_RECHECK_DEBOUNCE_MS) return;
    lastRecheck.current = now;
    void generalImageConnection.discover();
  };
  const recheckRef = useRef(recheck);
  recheckRef.current = recheck;
  useEffect(() => {
    if (!monitoring || !ENGINE_RECHECK_PHASES.has(state.phase)) return;
    const refresh = () => { if (!document.hidden) recheckRef.current(); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [monitoring, state.phase]);
  useEffect(() => () => { if (recheckTimer.current !== null) window.clearTimeout(recheckTimer.current); }, []);
  // Each Copy button shows its own outcome (its icon flips to a check, or a short failure line beside it); this only
  // arms the re-check, so a fix pasted into Terminal shows up without pressing Check.
  const copied = (outcome: 'copied' | 'failed') => {
    if (outcome !== 'copied') return;
    if (recheckTimer.current !== null) window.clearTimeout(recheckTimer.current);
    recheckTimer.current = window.setTimeout(() => { recheckTimer.current = null; recheckRef.current(); }, ENGINE_RECHECK_AFTER_COPY_MS);
  };
  useEffect(() => { if (setupRequest > 0) setSetupOpen(true); }, [setupRequest]);

  const phase = checking || methodStatus === 'checking' ? 'checking' : engineConnectionState(state, working || state.working === true);
  const unavailable = (phase === 'connected' || phase === 'runtime-unavailable') && methodStatus === 'unavailable';
  const info = ENGINE_CONNECTION_STATES[phase];
  // A ready engine whose provider reported a limit (quota, busy) says so; gating stays with the phase.
  const providerSentence = phase === 'provider-limited' || phase === 'connected' || phase === 'working' ? engineProviderStateSentence(state.worker) : null;
  const newerModelSentence = phase === 'connected' ? engineNewerModelSentence(state.worker) : null;
  const sentence = unavailable ? COPY.methodUnavailable
    : methodStatus === 'checking' && state.phase === 'connected' && !checking ? COPY.methodChecking : providerSentence ?? newerModelSentence ?? info.sentence;
  const imageServiceOff = phase === 'connected' && methodStatus === undefined && engineImageServiceOff(state);
  // A desktop shell that supervises the engine offers Start instead of Terminal commands when it is unreachable.
  const desktopAbsent = desktopEngine !== null && phase === 'absent' && !compact;
  // ... and Restart instead of Terminal restart commands when the engine refuses or lost this window.
  const desktopRestart = desktopEngine !== null && !compact && DESKTOP_RESTART_PHASES.has(phase);
  // The desktop engine's own setup gaps: no planner to plan with, or a sandbox that is not ready.
  const desktopSetupNotice = desktopEngine !== null && !compact ? desktopSetupLines(desktopEngine) : null;
  const showSetup = !desktopAbsent && !desktopRestart && !unavailable && (info.next === 'setup' || imageServiceOff);
  const setupVisible = showSetup && (setupOpen || phase === 'origin-refused');
  const capsAddress = !compact && state.worker !== null && variant !== 'project' && (!header || open)
    && (phase === 'connected' || phase === 'working')
    ? generalImageSessionAddress() : null;

  // One copyable command for every state that isn't ready; hidden while the setup panel already shows the same command (the doctor command stays: setup shows the start command, and Troubleshooting drops its doctor copy while this row is the fix).
  const fixKind = compact || unavailable || desktopAbsent || desktopRestart ? undefined : ENGINE_FIX_COMMANDS[phase];
  const fix = fixKind === undefined || (setupVisible && fixKind !== 'doctor') ? null
    : fixKind === 'doctor' ? { kind: fixKind, command: COPY.doctorCommand, label: COPY.copyDoctor }
      : { kind: fixKind, command: COPY.command, label: fixKind === 'restart' ? COPY.copyRestart : COPY.copy };

  const hostMismatch = !compact && (phase === 'proof-required' || phase === 'origin-refused') ? engineHostMismatch() : null;

  const check = async (connect = false) => {
    statusRef.current?.focus();
    setChecking(true);
    setChecked(true);
    try {
      if (connect) {
        await generalImageConnection.connect();
        if (generalImageConnection.get().phase === 'connected') onConnected?.();
      } else {
        await generalImageConnection.discover();
      }
    } finally { setChecking(false); }
  };

  const checkConnection = <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => void check()}>{COPY.checkAgain}</button>;
  // An icon close whose tooltip and accessible name are the same words, like Ask's own close.
  const dismissButton = onDismiss ? <Tooltip content={COPY.dismissAriaLabel} side="top"><button type="button" className="focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-secondary hover:bg-hover hover:text-primary"
    aria-label={COPY.dismissAriaLabel} onClick={onDismiss}><X size={14} aria-hidden="true" /></button></Tooltip> : null;
  // Three looks for thirteen states, drawn as a small signal glyph: ready (success hue, never Ask's orange, which reads as
  // an error at this size), needs action (warning hue) and checking (muted, lighting in turn). Hovering the dot reads the status sentence.
  const tone = engineConnectionTone(phase, unavailable);
  const dotTitle = compact && imageServiceOff ? `${sentence} ${COPY.imageServiceOff}` : sentence;
  const dot = <Tooltip content={dotTitle} side="top"><span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
    <EngineSignal tone={tone} live={info.live && !unavailable} />
  </span></Tooltip>;
  // A ready engine is the dot alone; its sentence stays for assistive technology and in the dot's tooltip.
  // A working engine is the dot as well: the engine panel's step rail already says what it is doing, so the sentence
  // would repeat it ("Image engine working…" over "Planning").
  const sentenceHidden = (phase === 'connected' || (phase === 'working' && variant !== 'project')) && sentence === info.sentence;
  const details = <div data-engine-connection={phase} className="grid gap-2 text-[11px] leading-4 text-secondary">
    <div className="flex min-w-0 items-center justify-between gap-2">
      <p ref={statusRef} tabIndex={-1} role="status" className="flex min-w-0 items-center gap-1.5"
        aria-description={compact && imageServiceOff ? COPY.imageServiceOff : undefined}>
        {dot}{compact ? <Tooltip content={imageServiceOff ? `${sentence} ${COPY.imageServiceOff}` : sentence} side="top"><span className={sentenceHidden ? 'sr-only' : 'truncate'}>{sentence}</span></Tooltip>
          : <span className={sentenceHidden ? 'sr-only' : undefined}>{sentence}</span>}
      </p>
      {!compact && !setupVisible ? dismissButton : null}
    </div>
    {!compact ? <>
      {hostMismatch ? <p data-engine-host-mismatch="true">{hostMismatch.sentence} <a className="focus-ring text-primary underline" href={hostMismatch.href}>{hostMismatch.linkText}</a>.</p> : null}
      {info.next === 'connect' ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => void check(true)}>{COPY.connect}</button> : null}
      {unavailable && onUseOnDevice ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => {
        setOpen(false);
        onUseOnDevice();
      }}>{COPY.useOnDevice}</button> : null}
      {imageServiceOff ? <p>{COPY.imageServiceOff}</p> : null}
      {capsAddress ? <GeneralImageWorkerCaps pairingAddress={capsAddress} /> : null}
      {phase === 'model-missing' ? <p>{COPY.providerSetup}</p> : null}
      {desktopAbsent ? <DesktopEngineControls view={desktopEngine} onStart={event => void desktopEngineStart.start(event, () => void check())} /> : null}
      {desktopRestart ? <DesktopEngineRestart view={desktopEngine} runActive={working || state.working === true}
        onRestart={event => void desktopEngineStart.restart(event, () => void check())} /> : null}
      {desktopSetupNotice ? <div className="grid gap-1" data-desktop-engine-setup={desktopSetupNotice.kind}>
        {desktopSetupNotice.lines.map(line => <p key={line}>{line}</p>)}
        {canOpenAccounts() ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => setAccountsOpen(true)}>{DESKTOP_ENGINE_COPY.setUpAccounts}</button> : null}
      </div> : null}
      {fix ? <div className="grid gap-1" data-engine-fix={fix.kind}>
        <p className="font-medium text-primary">{COPY.fixIt}</p>
        <CopyCommand command={fix.command} label={fix.label} onOutcome={copied} />
      </div> : null}
      {showSetup && phase !== 'origin-refused' && !(setupRequest > 0 && setupOpen) ? <button
        type="button" className={`${ASK_CONTROL_CLASS} w-fit`} aria-controls={setupVisible ? setupId : undefined} aria-expanded={setupOpen}
        onClick={() => setSetupOpen(value => !value)}>{setupVisible ? COPY.hideSetup : COPY.showSetup}</button> : null}
      {setupVisible ? <div className="grid gap-2 rounded border border-border bg-panel-raised p-2" data-engine-setup="true" id={setupId}>
        {phase !== 'origin-refused' ? <div className="flex items-start justify-between gap-2">
          <div className="grid gap-1"><p className="font-medium text-primary">{COPY.setup}</p><p>{COPY.prerequisites}</p></div>
          {dismissButton}
        </div> : dismissButton ? <div className="flex justify-end">{dismissButton}</div> : null}
        {COPY.repositoryLocation ? <p>{COPY.repositoryLocation}</p> : null}
        <CopyCommand command={COPY.command} label={phase === 'origin-refused' ? COPY.copyRestart : COPY.copy} onOutcome={copied}>
          {checkConnection}
        </CopyCommand>
        {variant !== 'project' ? <details className="min-w-0">
          <summary className="focus-ring w-fit cursor-pointer text-primary">{COPY.troubleshooting}</summary>
          <div className="mt-2 grid gap-2">
            <p>{COPY.imageServiceSetup}</p>
            {fixKind === 'doctor' ? null : <>
              <p>{COPY.doctor}</p>
              <CopyCommand command={COPY.doctorCommand} label={COPY.copyDoctor} onOutcome={copied} />
            </>}
          </div>
        </details> : null}
      </div> : null}
      {info.next === 'check' ? checkConnection : null}
    </> : null}
  </div>;

  const accounts = accountsOpen ? <Suspense fallback={null}><DesktopAccountsDialog host={getPlatformHost()} open onOpenChange={next => {
    if (next) return;
    setAccountsOpen(false);
    void desktopEngineStart.refreshSetup();
  }} /></Suspense> : null;

  if (!header) return <>{variant === 'project' ? details : <div className="px-3 py-1">{details}</div>}{accounts}</>;
  const label = !checked && phase === 'checking' ? COPY.idle : info.label;
  const badgeClass = 'focus-ring inline-flex h-8 min-w-[108px] max-w-full shrink-0 items-center justify-center gap-1.5 rounded px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary';
  const labelContent = <>{dot}<Tooltip content={label} side="top"><span aria-live="polite" className="truncate">{label}</span></Tooltip></>;

  return <><Popover.Root open={open} onOpenChange={next => {
    setOpen(next);
    if (next) void check();
  }}>
    <Popover.Trigger type="button" data-engine-status-badge className={badgeClass}>{labelContent}</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" aria-label={COPY.idle} sideOffset={5} collisionPadding={12}
        className="z-50 grid max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-24px)] overflow-auto rounded-floating border border-border bg-panel-raised p-3 shadow-lg"
        onOpenAutoFocus={event => { event.preventDefault(); statusRef.current?.focus(); }}>
        {details}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>{accounts}</>;
}

const SIGNAL_EASE = 'var(--ease-out, cubic-bezier(0.2, 0, 0, 1))';
const SIGNAL_PING_MS = 320;
// Three arcs over a source point on a 16-unit grid: radius 3, 6 and 9 about (8, 13), 50 degrees either side of up.
const SIGNAL_ARCS = [3, 6, 9].map(r => {
  const dx = Math.round(r * Math.sin(Math.PI * 50 / 180) * 100) / 100;
  const dy = Math.round(r * Math.cos(Math.PI * 50 / 180) * 100) / 100;
  return `M${8 - dx} ${13 - dy}A${r} ${r} 0 0 1 ${8 + dx} ${13 - dy}`;
});

function subscribeReducedMotion(notify: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  query.addEventListener?.('change', notify);
  return () => query.removeEventListener?.('change', notify);
}
const reducedMotionNow = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function useStill(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, reducedMotionNow, () => false);
}

/**
 * The engine's status as a 12px signal glyph: ready = three solid arcs (one soft ping when it becomes ready), checking =
 * arcs lighting in turn, needs action = dashed warn arcs over a "!". Decorative: the sentence beside it carries the words.
 * Under reduced motion nothing moves; the state still reads by shape and colour.
 */
function EngineSignal({ tone, live }: Readonly<{ tone: EngineConnectionTone; live: boolean }>) {
  const still = useStill();
  const ring = useRef<SVGCircleElement>(null);
  const previous = useRef(tone);
  useEffect(() => {
    const was = previous.current;
    previous.current = tone;
    const node = ring.current;
    if (tone !== 'ready' || was === 'ready' || still || !node || typeof node.animate !== 'function') return;
    node.animate([{ opacity: 0.55, transform: 'scale(0.4)' }, { opacity: 0, transform: 'scale(1)' }], { duration: SIGNAL_PING_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
  }, [tone, still]);
  const colour = tone === 'ready' ? 'text-success' : tone === 'action' ? 'text-warn' : 'text-muted';
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width="12" height="12" className={`shrink-0 ${colour}`}
    data-engine-connection-dot={live ? 'live' : 'idle'} data-engine-connection-tone={tone} data-engine-signal-motion={still ? 'still' : 'live'}
    fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" style={{ transition: `color 200ms ${SIGNAL_EASE}` }}>
    {tone === 'ready' ? <circle ref={ring} data-engine-signal-ping="true" cx="8" cy="13" r="7" stroke="none" fill="currentColor"
      style={{ opacity: 0, transformBox: 'fill-box', transformOrigin: 'center' }} /> : null}
    {SIGNAL_ARCS.map((d, index) => <path key={d} d={d} data-engine-signal-arc={index}
      strokeDasharray={tone === 'action' ? '1.6 2.2' : undefined} opacity={tone === 'checking' ? (still ? 0.5 : 0.25) : 1}>
      {tone === 'checking' && !still ? <animate attributeName="opacity" values="0.25;1;1;0.25" keyTimes="0;0.25;0.6;1" calcMode="spline"
        keySplines="0.2 0 0 1;0 0 1 1;0.4 0 1 1" dur="1.2s" begin={`${index * 0.2}s`} repeatCount="indefinite" /> : null}
    </path>)}
    {tone === 'action' ? <>
      <path d="M8 9.5V12" data-engine-signal-bang="true" />
      <circle cx="8" cy="14.5" r="0.4" fill="currentColor" stroke="currentColor" strokeWidth="1" />
    </> : <circle cx="8" cy="13.5" r="1.2" fill="currentColor" stroke="none" />}
  </svg>;
}

/** Whether the desktop host can show the Accounts dialog (it reports keys or AI tool accounts). */
function canOpenAccounts(): boolean {
  const host = getPlatformHost();
  return Boolean(host.keys) || Boolean(host.accounts);
}

/** The engine-setup lines a desktop panel shows: a failed start for want of a planner, and a sandbox that is not ready. */
function desktopSetupLines(view: DesktopEngineView): { readonly kind: string; readonly lines: readonly string[] } | null {
  const setup = view.setup;
  if (setup === null || setup.runtime === 'missing') return null;
  const lines: string[] = [];
  const needsAccount = view.state === 'failed' && setup.planner.chosen === null;
  if (needsAccount) lines.push(DESKTOP_ENGINE_COPY.needsAccount);
  if (setup.sandbox !== 'ready') lines.push(SANDBOX_COPY[setup.sandbox]);
  if (lines.length === 0) return null;
  return { kind: needsAccount ? 'needs-account' : `sandbox-${setup.sandbox}`, lines };
}

/** Phases a desktop engine fixes by restarting; the web panel shows a Terminal restart command for each. */
const DESKTOP_RESTART_PHASES: ReadonlySet<EngineConnectionState> = new Set(['origin-refused', 'proof-required', 'interrupted']);

function DesktopEngineControls({ view, onStart }: Readonly<{ view: DesktopEngineView; onStart: (event: ReactMouseEvent<HTMLButtonElement>) => void }>) {
  const state = view.pending && view.state !== 'draining' ? 'starting' : view.state;
  if (view.stopping) return <div className="grid gap-1" data-desktop-engine="stopping"><p>{DESKTOP_ENGINE_COPY.stopping}</p></div>;
  const line = view.pairingFailed ? DESKTOP_ENGINE_COPY.pairingFailed : state === null ? null
    : state === 'not-configured' && view.setup?.runtime === 'repo' ? DESKTOP_ENGINE_COPY.devNotConfigured : DESKTOP_ENGINE_COPY[state];
  // Starting and draining wait for the shell; every other state can be started (port-busy only once the other engine
  // is gone, and the editor never offers to stop it).
  const label = state === 'starting' || state === 'draining' ? null
    : view.pairingFailed || state === 'failed' || state === 'port-busy' ? DESKTOP_ENGINE_COPY.tryAgain
      : state === 'running' ? DESKTOP_ENGINE_COPY.connect : DESKTOP_ENGINE_COPY.start;
  return <div className="grid gap-1" data-desktop-engine={state ?? 'unknown'}>
    {line ? <p>{line}</p> : null}
    {state === 'not-configured' && !view.pairingFailed && view.setup?.runtime === 'repo' ? <p>{DESKTOP_ENGINE_COPY.notConfiguredWhere}</p> : null}
    {label ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={onStart}>{label}</button> : null}
  </div>;
}

// Restart stops whatever the engine is doing, so with a run active the first click only says so and the second restarts.
function DesktopEngineRestart({ view, runActive, onRestart }: Readonly<{
  view: DesktopEngineView; runActive: boolean; onRestart: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}>) {
  const [confirming, setConfirming] = useState(false);
  const busy = view.stopping || view.pending || view.state === 'starting' || view.state === 'draining';
  const line = view.stopping ? DESKTOP_ENGINE_COPY.stopping
    : view.pending || view.state === 'starting' ? DESKTOP_ENGINE_COPY.starting
      : view.state === 'draining' ? DESKTOP_ENGINE_COPY.draining
        : view.stopFailed ? DESKTOP_ENGINE_COPY.stopFailed
          : view.pairingFailed ? DESKTOP_ENGINE_COPY.pairingFailed
            : view.state === 'failed' || view.state === 'port-busy' || view.state === 'not-configured' ? DESKTOP_ENGINE_COPY[view.state] : null;
  const confirm = confirming && runActive;
  return <div className="grid gap-1" data-desktop-engine-restart={view.stopping ? 'stopping' : busy ? 'starting' : confirm ? 'confirm' : 'ready'}>
    <p>{line ?? DESKTOP_ENGINE_COPY.restartReason}</p>
    {busy ? null : <>
      {confirm ? <p>{DESKTOP_ENGINE_COPY.restartStopsRun}</p> : null}
      <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={event => {
        if (runActive && !confirming) { setConfirming(true); return; }
        setConfirming(false);
        onRestart(event);
      }}>{confirm ? DESKTOP_ENGINE_COPY.restartConfirm : DESKTOP_ENGINE_COPY.restart}</button>
    </>}
  </div>;
}

function CopyCommand({ command, label, onOutcome, children }: Readonly<{ command: string; label: string; onOutcome: (outcome: 'copied' | 'failed') => void; children?: ReactNode }>) {
  // The outcome lives on the button: a check for a moment after a copy, or the way forward beside it when the
  // clipboard refuses. Assistive technology hears "Copied" from a visually hidden status.
  const [outcome, setOutcome] = useState<'copied' | 'failed' | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  const settle = (next: 'copied' | 'failed') => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setOutcome(next);
    if (next === 'copied') timer.current = window.setTimeout(() => { timer.current = null; setOutcome(null); }, ENGINE_COPY_CONFIRM_MS);
    onOutcome(next);
  };
  const Icon = outcome === 'copied' ? Check : Copy;
  return <div className="grid min-w-0 gap-1">
    <code className="break-words whitespace-pre-wrap text-primary">{command}</code>
    <div className="flex flex-wrap items-center gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} inline-flex w-fit items-center gap-1.5`} onClick={async () => {
      try { await navigator.clipboard.writeText(command); settle('copied'); }
      catch { settle('failed'); }
    }}><Icon aria-hidden="true" data-engine-copy-icon={outcome === 'copied' ? 'check' : 'copy'} className={`h-3.5 w-3.5 shrink-0 ${outcome === 'copied' ? 'text-success' : ''}`} />{label}</button>{children}
      {outcome ? <span role="status" className={outcome === 'failed' ? 'basis-full' : 'sr-only'}>{outcome === 'copied' ? COPY.copied : COPY.copyFailed}</span> : null}</div>
  </div>;
}
