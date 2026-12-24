import { AccountsDialogWait } from '@/ui/dialogs/accounts/AccountsDialogWait';
import { Suspense, lazy, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Check, Copy } from 'lucide-react';
import type { GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { usePrefersReducedMotion } from '@/ui/primitives/compareSplit';
import { ASK_RING_RADIUS } from '@/ui/primitives/askSpark';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { engineProblemOnDesktop } from './engineProblemCopy';
import { engineProblemFix, type EngineProblemFixAction } from './engineProblemFix';
import { ENGINE_FAILURE_COPY, ENGINE_PROBLEM_FIX_COPY as COPY, engineProblemWaitLabel } from './engineProblemFixCopy';
import { engineFailureSends, engineFailureView, type EngineFailure, type EngineFailureAction, type EngineFailureActionKind } from './engineFailureView';
import { generalImageConnection } from './generalImageConnection';
import { DESKTOP_ENGINE_COPY, desktopEngineStart, useDesktopEngine } from './desktopEngineStart';

// A leaf beside engineProblemCopy.ts: it never imports the request panel or GeneralImageConnectionStatus, so Ask's Send
// card can mount it without pulling either into Ask's chunk. The Accounts dialog loads only when a person opens it.
const DesktopAccountsDialog = lazy(() => import('@/ui/dialogs/accounts/DesktopAccountsDialog'));

/** A re-check that answers at once still shows its busy mark this long, so the button never flickers. */
export const ENGINE_PROBLEM_CHECK_MIN_MS = 400;
/** Words that hang on a usage limit re-read the clock on this beat, aligned to the clock so it never drifts. */
export const ENGINE_PROBLEM_WAIT_TICK_MS = 30_000;
const COPY_CONFIRM_MS = 2_000;
/** 14 px glyphs on the 16-unit grid draw a 1.5 px stroke. */
const STROKE_14 = (1.5 * 16) / 14;

/**
 * Renders the caller again on each 30-second mark of the clock until `until`, and at that moment itself, so nothing on
 * screen goes on saying a limit is on once it has reset. The caller reads the clock as it renders, so a slow timer never
 * drifts the words. Null, or a time that has come, waits for nothing.
 */
export function useClockUntil(until: number | null): void {
  const [woke, wake] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const at = Date.now();
    if (until === null || at >= until) return undefined;
    const timer = window.setTimeout(wake, Math.min(until - at, ENGINE_PROBLEM_WAIT_TICK_MS - (at % ENGINE_PROBLEM_WAIT_TICK_MS)));
    return () => window.clearTimeout(timer);
  }, [until, woke]);
}

export interface EngineProblemFixRowProps {
  readonly problem: GeneralImageEngineProblem;
  /** Send is withheld for this problem: the first fix carries the primary look, since it is the way forward. */
  readonly blocking: boolean;
  /** A run is going; Restart then asks a second click, as the engine panel's Restart does. */
  readonly runActive?: boolean;
}

/**
 * The fix for an engine problem as controls directly under its sentence. Presentation only: nothing here sends, signs in,
 * reads or stores a key, or changes when Send is allowed; each control opens, re-checks or restarts what the person could
 * already reach by hand, and Restart keeps the engine panel's two-click rule while a run is going.
 */
export function EngineProblemFixRow({ problem, blocking, runActive = false }: EngineProblemFixRowProps) {
  const desktopEngine = useDesktopEngine();
  const [now] = useState(() => Date.now());
  // Restart needs a shell that supervises the engine; without one the button would do nothing.
  const actions = engineProblemFix(problem, { desktop: engineProblemOnDesktop(), now }).filter(action => action.kind !== 'restart-engine' || desktopEngine !== null);
  if (actions.length === 0) return null;
  return <div role="group" aria-label={COPY.rowLabel} data-engine-problem-fix={problem.kind} className="flex min-w-0 flex-wrap items-center gap-2">
    {actions.map((action, index) => <FixControl key={action.kind} action={action} primary={blocking && index === 0} runActive={runActive} />)}
  </div>;
}

function FixControl({ action, primary, runActive }: Readonly<{ action: EngineProblemFixAction; primary: boolean; runActive: boolean }>) {
  const className = primary ? ASK_PRIMARY_CLASS : ASK_CONTROL_CLASS;
  switch (action.kind) {
    case 'open-accounts': return <OpenAccounts className={className} />;
    case 'restart-engine': return <RestartEngine className={className} runActive={runActive} />;
    case 'copy-command': return <CopyCommand className={className} command={action.command} label={action.label} />;
    case 'wait-until': return <WaitUntil until={action.until} />;
    case 'check-again': return <CheckAgain className={className} arrived={false} label={COPY.checkConnection} />;
  }
}

function OpenAccounts({ className }: Readonly<{ className: string }>) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" data-engine-problem-fix-action="open-accounts" className={`${className} w-fit`} onClick={() => setOpen(true)}>{COPY.openAccounts}</button>
    {open ? <Suspense fallback={<AccountsDialogWait onClose={() => setOpen(false)} />}><DesktopAccountsDialog host={getPlatformHost()} open onOpenChange={next => {
      if (next) return;
      setOpen(false);
      // What changed in Accounts reaches the engine's next status read; read it now so the sentence can clear.
      void desktopEngineStart.refreshSetup().then(() => generalImageConnection.discover());
    }} /></Suspense> : null}
  </>;
}

// Restart stops whatever the engine is doing, so with a run going the first click only says so and the second restarts.
function RestartEngine({ className, runActive }: Readonly<{ className: string; runActive: boolean }>) {
  const view = useDesktopEngine();
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [confirming, setConfirming] = useState(false);
  const active = runActive || connection.working === true;
  const busy = view === null || view.stopping || view.pending || view.state === 'starting' || view.state === 'draining';
  const confirm = confirming && active;
  // The question takes the button's own place, so the second click of a double click must not answer it.
  const seatHeld = useHeldAfterSwap(confirm ? 'confirm-restart' : 'ask');
  return <>
    <button type="button" data-engine-problem-fix-action="restart-engine" data-engine-problem-restart={confirm ? 'confirm' : busy ? 'busy' : 'ready'}
      className={`${className} w-fit`} {...busyRefusal(busy || (confirm && seatHeld), (event: ReactMouseEvent<HTMLButtonElement>) => {
        if (active && !confirming) { setConfirming(true); return; }
        setConfirming(false);
        void desktopEngineStart.restart(event, () => void generalImageConnection.discover());
      })}>{confirm ? DESKTOP_ENGINE_COPY.restartConfirm : DESKTOP_ENGINE_COPY.restart}</button>
    {confirm ? <span role="status" className="text-[12px] leading-4 text-secondary">{DESKTOP_ENGINE_COPY.restartStopsRun}</span> : null}
  </>;
}

function CopyCommand({ className, command, label }: Readonly<{ className: string; command: string; label: string }>) {
  // The outcome lives on the button: a check for a moment after a copy, or the command itself beside it when the
  // clipboard refuses. Assistive technology hears "Copied" from a visually hidden status.
  const [outcome, setOutcome] = useState<'copied' | 'failed' | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  const settle = (next: 'copied' | 'failed') => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = next === 'copied' ? window.setTimeout(() => { timer.current = null; setOutcome(null); }, COPY_CONFIRM_MS) : null;
    setOutcome(next);
  };
  const Icon = outcome === 'copied' ? Check : Copy;
  return <>
    <button type="button" data-engine-problem-fix-action="copy-command" className={`${className} w-fit gap-1.5`} onClick={async () => {
      try { await navigator.clipboard.writeText(command); settle('copied'); } catch { settle('failed'); }
    }}><Icon aria-hidden="true" size={14} strokeWidth={1.5} absoluteStrokeWidth data-engine-problem-copy-icon={outcome === 'copied' ? 'check' : 'copy'}
        className={`shrink-0 ${outcome === 'copied' ? 'text-success' : ''}`} />{label}</button>
    {outcome === 'failed' ? <span role="status" className="basis-full break-words text-[12px] leading-4 text-secondary">{COPY.copyFailed} <code className="text-primary">{command}</code></span>
      : outcome === 'copied' ? <span role="status" className="sr-only">{COPY.copied}</span> : null}
  </>;
}

/** A still line of text until the usage limit lifts, then Check Again in its place. */
function WaitUntil({ until }: Readonly<{ until: number }>) {
  useClockUntil(until);
  const now = Date.now();
  if (now >= until) return <CheckAgain className={ASK_CONTROL_CLASS} arrived={true} label={COPY.checkAgain} />;
  // Plain words with the clock, not a pill: nothing here can be pressed until the limit lifts.
  return <span data-engine-problem-wait="true" className="numeric inline-flex min-h-7 w-fit items-center gap-1.5 text-[12px] leading-4 text-secondary">
    <ClockGlyph /><span>{engineProblemWaitLabel(until, now)}</span>
  </span>;
}

function CheckAgain({ className, arrived, label, primary = false, onChecked }: Readonly<{ className: string; arrived: boolean; label: string; primary?: boolean; onChecked?: () => void }>) {
  const [busy, setBusy] = useState(false);
  const still = usePrefersReducedMotion();
  const live = useRef(true);
  const button = useRef<HTMLButtonElement>(null);
  const glyph = useRef<HTMLSpanElement>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // Arriving from the countdown: the button crossfades in where the chip was and its glyph swells once (confirm).
  useLayoutEffect(() => {
    if (!arrived || still) return;
    if (typeof button.current?.animate === 'function') button.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
    if (typeof glyph.current?.animate === 'function') {
      glyph.current.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: MOTION_MS.arrive, easing: MOTION_EASE.ai });
    }
  }, [arrived, still]);
  const check = async () => {
    if (busy) return;
    setBusy(true);
    const started = Date.now();
    try { await generalImageConnection.discover(); } catch { /* The connection's own state says what it found. */ }
    const left = ENGINE_PROBLEM_CHECK_MIN_MS - (Date.now() - started);
    if (left > 0) await new Promise(resolve => window.setTimeout(resolve, left));
    if (!live.current) return;
    setBusy(false);
    onChecked?.();
  };
  return <button ref={button} type="button" data-engine-problem-fix-action="check-again" data-engine-failure-primary={primary ? 'check-again' : undefined} data-engine-problem-checking={busy ? 'true' : undefined}
    aria-busy={busy || undefined} className={`${className} w-fit gap-1.5`} onClick={() => void check()}>
    <span ref={glyph} aria-hidden="true" className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">{busy ? <BusyMark size={14} /> : <AskGlyph name="retry" size={14} />}</span>
    <SteadyLabel busy={busy} rest={label} working={COPY.checking} />
  </button>;
}

/** Draws each solid stroke of a just-mounted glyph in turn (pathLength 1, dash offset 1 to 0); still under reduced motion. */
function useDrawOnMount(root: { readonly current: SVGSVGElement | null }) {
  // Read once: a later change of preference leaves the drawn glyph as it is rather than drawing it again.
  const still = useRef(usePrefersReducedMotion());
  useLayoutEffect(() => {
    if (still.current || !root.current) return;
    root.current.querySelectorAll<SVGElement>('[data-draw]').forEach((path, index) => {
      if (typeof path.animate !== 'function') return;
      path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: MOTION_MS.arrive, delay: index * MOTION_MS.stagger, easing: MOTION_EASE.out, fill: 'backwards' });
    });
  }, [root]);
}

/** The shared ring with clock hands: time until the limit lifts. Local until the shared glyph module lands. */
function ClockGlyph() {
  const root = useRef<SVGSVGElement>(null);
  useDrawOnMount(root);
  return <svg ref={root} aria-hidden="true" focusable="false" data-engine-wait-glyph="true" viewBox="0 0 16 16" width="14" height="14" className="shrink-0"
    fill="none" stroke="currentColor" strokeWidth={STROKE_14} strokeLinecap="round" strokeLinejoin="round">
    <circle data-draw="" cx="8" cy="8" r={ASK_RING_RADIUS} pathLength={1} strokeDasharray="1" />
    <path data-draw="" d="M8 4.75V8L10.25 9.5" pathLength={1} strokeDasharray="1" />
  </svg>;
}

/** The quiet second action and the Details summary: 28 px on fine pointers, the 44 px floor kept on coarse ones. */
const QUIET_CLASS = 'focus-ring inline-flex min-h-7 w-fit items-center rounded px-0.5 text-[12px] leading-4 text-secondary underline-offset-2 transition-colors duration-150 ease-pro hover:text-primary hover:underline aria-disabled:cursor-default aria-disabled:text-[var(--button-disabled-text)] aria-disabled:hover:no-underline aria-disabled:hover:text-[var(--button-disabled-text)] [@media(pointer:coarse)]:min-h-11';

export type EngineFailureHandlers = Readonly<{
  onTryAgain?: () => void;
  /** The ordinary send of the held request, with its consent and spending checks; only ever called from a click. */
  onSendAgain?: () => void;
  onReword?: () => void;
  onOnDevice?: () => void;
  /** The engine door. Without one, Fix in Image Engine… opens desktop Accounts, or checks the connection again on the web. */
  onOpenEngineDoor?: () => void;
}>;

export interface EngineFailureCardProps extends EngineFailureHandlers {
  readonly failure: EngineFailure;
  /** The state mark beside the sentence; the caller picks it so Ask and the request panel keep their own marks. */
  readonly mark: ReactNode;
  /** Defaults to "Your photo is unchanged."; null where the state cannot promise it. */
  readonly reassurance?: string | null;
  /** The request's words have an on-device way to do them (usage limit only). */
  readonly onDevice?: boolean;
  /** False when the same request cannot be sent again: its choices changed (usage limit only). */
  readonly resend?: boolean;
  /** A run or a transition is in flight: the primary refuses with aria-disabled. */
  readonly busy?: boolean;
  /** Starting is refused for now, which refuses only a primary that sends the request. */
  readonly startRefused?: boolean;
  /** What pressing Try Again or Send Again shares, said beside it (consent); never shown for the other actions. */
  readonly consent?: ReactNode;
  /** Support material, behind a closed "Details". */
  readonly details?: ReactNode;
  readonly className?: string;
}

/**
 * Every engine failure as one card: the state mark and one sentence, "Your photo is unchanged.", the steps no button can
 * take when there are any, one primary action where the page has one, at most one quiet second action, and Details closed.
 * Presentation only: no action fires by itself. A usage limit holds Send Again (shown, refused) beside why and until when;
 * when the reset passes the words change to "The image engine is back." and Send Again waits for a click.
 */
export function EngineFailureCard({ failure, mark, reassurance = ENGINE_FAILURE_COPY.unchanged, onDevice = false, resend = true, busy = false, startRefused = false, consent, details, className, ...handlers }: EngineFailureCardProps) {
  const consentId = useId();
  const waitId = useId();
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const desktopEngine = useDesktopEngine();
  const shown = engineFailureView(failure, { now: Date.now(), door: handlers.onOpenEngineDoor !== undefined, onDevice: onDevice && handlers.onOnDevice !== undefined,
    desktop: engineProblemOnDesktop(), restarts: desktopEngine !== null, resend });
  useClockUntil(shown.changesAt);
  const openDoor = () => {
    if (handlers.onOpenEngineDoor) { handlers.onOpenEngineDoor(); return; }
    if (engineProblemOnDesktop()) { setAccountsOpen(true); return; }
    void generalImageConnection.discover().catch(() => undefined);
  };
  const run = (kind: EngineFailureActionKind) => {
    switch (kind) {
      case 'try-again': handlers.onTryAgain?.(); return;
      case 'send-again': handlers.onSendAgain?.(); return;
      case 'reword':
      case 'change-request': handlers.onReword?.(); return;
      case 'on-device': handlers.onOnDevice?.(); return;
      case 'open-power': setAccountsOpen(true); return;
      case 'fix-in-engine':
      case 'engine': openDoor(); return;
      // Drawn by controls of their own below.
      case 'check-again':
      case 'restart-engine': return;
    }
  };
  // Whichever button sends, it is refused while Start is and has the consent beside it.
  const consentShown = Boolean(consent) && (engineFailureSends(shown.primary) || engineFailureSends(shown.secondary));
  const consentFor = (item: EngineFailureAction) => (consentShown && engineFailureSends(item) ? consentId : '');
  const refuse = (item: EngineFailureAction) => !item.enabled || (busy && (item === shown.primary || engineFailureSends(item))) || (startRefused && engineFailureSends(item));
  return <section aria-label={ENGINE_FAILURE_COPY.title} data-engine-failure-card={failure.kind} className={`grid gap-2 ${className ?? ''}`}>
    <div className="grid grid-cols-[20px_1fr] gap-x-2.5 gap-y-1">
      <span className="inline-flex h-5 w-5 items-center justify-center text-secondary">{mark}</span>
      <p role="status" data-engine-failure-sentence="true" className="col-start-2 min-w-0 break-words text-[13px] font-medium leading-5 text-primary">{shown.sentence}</p>
      {reassurance ? <p data-engine-failure-reassurance="true" className="col-start-2 min-w-0 break-words text-[12px] leading-4 text-secondary">{reassurance}</p> : null}
      {shown.note ? <div data-engine-failure-note="true" className="col-start-2 grid min-w-0 gap-1 break-words text-[12px] leading-4 text-secondary">
        <p>{shown.note}</p>
        {shown.command ? <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><code className="select-all rounded bg-panel px-1.5 py-1 text-primary">{shown.command}</code><CopyCommand className={QUIET_CLASS} command={shown.command} label={ENGINE_FAILURE_COPY.actions.copyUpdate} /></p> : null}
      </div> : null}
    </div>
    {consentShown ? <div id={consentId} className="grid gap-1 break-words text-[11px] leading-4 text-secondary">{consent}</div> : null}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {shown.primary?.kind === 'check-again' ? <CheckAgain primary className={ASK_PRIMARY_CLASS} arrived={false} label={shown.primary.label} onChecked={() => setChecked(true)} />
        : shown.primary ? <button type="button" data-engine-failure-primary={shown.primary.kind} className={`${ASK_PRIMARY_CLASS} w-fit`}
          aria-disabled={refuse(shown.primary) || undefined} aria-describedby={`${consentFor(shown.primary)} ${shown.wait ? waitId : ''}`.trim() || undefined}
          onClick={() => { if (!refuse(shown.primary!)) run(shown.primary!.kind); }}>{shown.primary.label}</button> : null}
      {shown.wait ? <span id={waitId} data-engine-failure-wait="true" className="numeric inline-flex min-h-7 items-center gap-1.5 text-[12px] leading-4 text-secondary"><ClockGlyph /><span>{shown.wait}</span></span> : null}
      {shown.secondary?.kind === 'restart-engine' ? <RestartEngine className={QUIET_CLASS} runActive={false} />
        : shown.secondary ? <button type="button" data-engine-failure-secondary={shown.secondary.kind} className={QUIET_CLASS}
          aria-disabled={refuse(shown.secondary) || undefined} aria-describedby={consentFor(shown.secondary) || undefined}
          onClick={() => { if (!refuse(shown.secondary!)) run(shown.secondary!.kind); }}>{shown.secondary.label}</button> : null}
      {checked && failure.kind === 'outdated' ? <span role="status" data-engine-failure-checked="true" className="text-[12px] leading-4 text-secondary">{ENGINE_FAILURE_COPY.notRestarted}</span> : null}
      {details ? <details data-engine-failure-details="true" className="group ml-auto">
        <summary className="focus-ring inline-flex min-h-7 w-fit cursor-pointer list-none items-center gap-1.5 rounded px-1.5 text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [&::-webkit-details-marker]:hidden [@media(pointer:coarse)]:min-h-11">
          <ChevronRight aria-hidden="true" size={14} strokeWidth={1.5} absoluteStrokeWidth className="shrink-0 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" />{ENGINE_FAILURE_COPY.details}
        </summary>
        <div className="pt-1">{details}</div>
      </details> : null}
    </div>
    {accountsOpen ? <Suspense fallback={<AccountsDialogWait onClose={() => setAccountsOpen(false)} />}><DesktopAccountsDialog host={getPlatformHost()} open onOpenChange={next => {
      if (next) return;
      setAccountsOpen(false);
      void desktopEngineStart.refreshSetup().then(() => generalImageConnection.discover());
    }} /></Suspense> : null}
  </section>;
}
