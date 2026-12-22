import { Suspense, lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as Popover from '@radix-ui/react-popover';
import { Check, X } from 'lucide-react';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { SANDBOX_COPY } from '@/ui/dialogs/accounts/sandboxCopy';
import { generalImageConnection, generalImageSessionAddress, type EngineConnection } from './generalImageConnection';
import {
  ENGINE_CONNECTION_COPY, ENGINE_RECHECK_AFTER_COPY_MS, ENGINE_RECHECK_DEBOUNCE_MS, ENGINE_RECHECK_PHASES,
  engineConnectionState, engineHostMismatch, engineImageServiceOff, engineNewerModelSentence, engineProviderStateSentence,
} from './generalImageConnectionCopy';
import { DESKTOP_ENGINE_COPY, desktopEngineStart, useDesktopEngine, type DesktopEngineView } from './desktopEngineStart';
import { EngineSignal } from './EngineSignal';
import { EngineCopyCommand } from './EngineCopyCommand';
import { GeneralImageWorkerCaps } from './GeneralImageWorkerCaps';
import { plannerDisplayName } from './generalImageDisplayNames';
import { engineEstimate } from './generalImageEstimate';
import { ENGINE_CHECK_MIN_MS, ENGINE_DOOR_COPY as COPY } from './engineDoorCopy';
import { engineDoorView, type EngineDoorAction } from './engineDoorView';
import { usesAppEngineSetup } from './generalImageSetupCopy';
import { returnEngineDoorFocus } from './engineDoorFocus';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';

// The desktop Accounts dialog loads only when a person opens it from the door on the desktop app; the web never loads it.
const DesktopAccountsDialog = lazy(() => import('@/ui/dialogs/accounts/DesktopAccountsDialog'));

export { ENGINE_CHECK_MIN_MS };
/** How long "Engine on" and its tick stay before a door that was waiting for the engine closes itself. */
export const ENGINE_DOOR_CONNECTED_CLOSE_MS = 1_200;

export interface EngineDoorBodyProps {
  /** A request is running: Restart then asks once before it stops the run. */
  readonly working?: boolean;
  readonly onConnected?: () => void;
  /** Done, and the close after "Engine on"; without it the On state draws no Done button. */
  readonly onDone?: () => void;
  /** An icon close in the headline row (an inline door the person can put away). */
  readonly onDismiss?: () => void;
  readonly methodStatus?: 'checking' | 'unavailable';
  readonly onUseOnDevice?: () => void;
  /** The transport phase a caller already holds (a reconnect block); the connection store's phase otherwise. */
  readonly phase?: EngineConnection['phase'];
  /** A lost pairing: the caller's Reconnect (it rebinds its own form) replaces the door's default reconnect. */
  readonly reconnect?: Readonly<{ reconnecting: boolean; disabled?: boolean; onReconnect: () => void }>;
  /** The desktop Start for a caller that pairs its own form after the engine starts. */
  readonly onStart?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  /** The engine address field: one disclosure below the action while the engine is not on, never once it is. */
  readonly address?: ReactNode;
  /** The address disclosure's words where they differ (the desktop app tucks it under "Advanced"). */
  readonly addressLabel?: string;
  /** The address disclosure starts open (an offered address to confirm). */
  readonly addressOpen?: boolean;
  readonly statusRef?: Ref<HTMLParagraphElement>;
  /** Re-check an unreachable engine when the window regains focus (an inactive status leaves it off). Defaults to true. */
  readonly recheckOnFocus?: boolean;
  /** The popover door: a Terminal command shows only when the person asks for it, or when copying it fails. */
  readonly commandOnAsk?: boolean;
}

/**
 * The one body every engine surface draws: a headline, one sentence, one filled button, and in the On state the
 * engine's details and three quiet links. Each button calls a handler that already existed (desktop Start and Restart
 * with the person's click, the pairing Connect, Reconnect, the Accounts dialog, the clipboard); nothing here pairs,
 * signs in or spends on its own. Discovery after a copied command only finds the engine; pairing stays behind Connect.
 */
export function EngineDoorBody({ phase: phaseOverride, working = false, onConnected, onDone, onDismiss, methodStatus, onUseOnDevice, reconnect, onStart, address, addressLabel = COPY.address, addressOpen = false, statusRef, recheckOnFocus = true, commandOnAsk = false }: EngineDoorBodyProps) {
  const stored = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const state = phaseOverride === undefined || phaseOverride === stored.phase ? stored : { ...stored, phase: phaseOverride, worker: phaseOverride === 'connected' ? stored.worker : null };
  const desktopEngine = useDesktopEngine();
  // The desktop app's wording (no Terminal) whenever the host is the app, whether or not its shell supervises the engine.
  const desktop = desktopEngine !== null || usesAppEngineSetup();
  const [checking, setChecking] = useState(false);
  const [defaultReconnecting, setDefaultReconnecting] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [commandAsked, setCommandAsked] = useState(false);
  const paidImagesTurnedOff = usePaidImageGenerationPreference(s => s.choice) === false;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const phase = checking || methodStatus === 'checking' ? 'checking' : engineConnectionState(state, working || state.working === true);
  const accounts = desktop && canOpenAccounts();
  const view = engineDoorView({
    state: phase,
    surface: desktop ? 'desktop' : 'browser',
    supervised: desktopEngine !== null,
    startCommand: ENGINE_CONNECTION_COPY.command,
    checkCommand: ENGINE_CONNECTION_COPY.doctorCommand,
    hostMismatch: phase === 'proof-required' || phase === 'origin-refused' ? engineHostMismatch() : null,
    providerSentence: phase === 'provider-limited' || phase === 'working' || phase === 'connected'
      ? engineProviderStateSentence(state.worker) ?? (phase === 'connected' ? engineNewerModelSentence(state.worker) : null) : null,
    providerSignedOut: state.worker?.providerState?.kind === 'signed-out',
    desktop: desktopEngine,
    devCheckout: desktopEngine?.setup?.runtime === 'repo',
    accounts,
    firstTime: state.seen !== true,
    needsReconnect: reconnect !== undefined || state.needsReconnect === true,
    reconnecting: reconnect?.reconnecting ?? defaultReconnecting,
    checkingSentence: methodStatus === 'checking' && !checking && stored.phase === 'connected' ? ENGINE_CONNECTION_COPY.methodChecking : undefined,
    methodUnavailable: methodStatus === 'unavailable',
    methodUnavailableSentence: methodStatus === 'unavailable' ? ENGINE_CONNECTION_COPY.methodUnavailable : undefined,
    useOnDevice: onUseOnDevice !== undefined,
    imagesOn: !engineImageServiceOff(state) && (state.worker?.imageService ?? null) !== null,
    paidImagesTurnedOff,
    on: { planner: plannerDisplayName(state.worker), usualMinutes: state.worker ? engineEstimate(state.worker).minutes : null, spend: null },
  });

  // Re-check an engine that is not reachable or ready on window focus, and once a moment after a command is copied, so a
  // fix made in Terminal shows up without a press (generalImageConnectionCopy ENGINE_RECHECK_PHASES).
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
    if (!waiting && !(recheckOnFocus && ENGINE_RECHECK_PHASES.has(state.phase))) return;
    const refresh = () => { if (!document.hidden) recheckRef.current(); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [waiting, recheckOnFocus, state.phase]);
  useEffect(() => () => { if (recheckTimer.current !== null) window.clearTimeout(recheckTimer.current); }, []);
  const copied = (outcome: 'copied' | 'failed') => {
    // A refused copy says to type the command, so it is shown.
    if (outcome === 'failed') setCommandAsked(true);
    if (outcome !== 'copied') return;
    setWaiting(true);
    if (recheckTimer.current !== null) window.clearTimeout(recheckTimer.current);
    recheckTimer.current = window.setTimeout(() => { recheckTimer.current = null; recheckRef.current(); }, ENGINE_RECHECK_AFTER_COPY_MS);
  };
  // While waiting: an engine that connects draws the tick and the door closes itself; one that is only found stops the
  // wait, because pairing it takes the person's own Connect.
  useEffect(() => {
    if (!waiting) return;
    if (view.on) { setWaiting(false); setArrived(true); return; }
    if (view.action.kind === 'connect' || view.action.kind === 'reconnect') setWaiting(false);
  }, [waiting, view.on, view.action.kind]);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  useEffect(() => {
    if (!arrived) return;
    const timer = window.setTimeout(() => { setArrived(false); onDoneRef.current?.(); }, ENGINE_DOOR_CONNECTED_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [arrived]);

  // 'paired' follows desktop Start/Restart after desktopEngineStart pairs the window: it discovers the new offer
  // without calling connect(), notifies onConnected once connected, and arms the brief "Engine on" close when the
  // door is a popover with onDone.
  const check = async (mode: 'discover' | 'connect' | 'paired' = 'discover') => {
    if (mounted.current) setChecking(true);
    const started = Date.now();
    try {
      if (mode === 'connect') await generalImageConnection.connect();
      else await generalImageConnection.discover();
      if (mode !== 'discover' && mounted.current) {
        const latest = generalImageConnection.get();
        if (latest.phase === 'connected') {
          onConnectedRef.current?.();
          if (mode === 'paired' && onDoneRef.current && methodStatus !== 'unavailable' && latest.needsReconnect !== true) {
            const ready = engineConnectionState(latest, working || latest.working === true);
            if (ready === 'connected' || ready === 'working' || ready === 'replay') setArrived(true);
          }
        }
      }
    } finally {
      const left = mode === 'discover' ? ENGINE_CHECK_MIN_MS - (Date.now() - started) : 0;
      if (left > 0) await new Promise(resolve => window.setTimeout(resolve, left));
      if (mounted.current) setChecking(false);
    }
  };
  const checkRef = useRef(check);
  checkRef.current = check;
  const reconnectDefault = async () => {
    if (defaultReconnecting) return;
    setDefaultReconnecting(true);
    try {
      await generalImageConnection.reconnect();
      if (generalImageConnection.get().phase === 'connected') onConnectedRef.current?.();
    } finally { if (mounted.current) setDefaultReconnecting(false); }
  };

  const run = (action: EngineDoorAction, event: ReactMouseEvent<HTMLButtonElement>) => {
    if (action.busy) return;
    switch (action.kind) {
      case 'start-engine':
        if (onStart) onStart(event);
        else void desktopEngineStart.start(event, () => void checkRef.current('paired'));
        return;
      case 'restart-engine':
        // Restart stops whatever the engine is doing, so with a run active the first click only says so.
        if ((working || state.working === true) && !confirmRestart) { setConfirmRestart(true); return; }
        setConfirmRestart(false);
        void desktopEngineStart.restart(event, () => void checkRef.current('paired'));
        return;
      case 'connect': void check('connect'); return;
      case 'reconnect':
        if (reconnect) { if (!reconnect.disabled) reconnect.onReconnect(); }
        else void reconnectDefault();
        return;
      case 'open-accounts': setAccountsOpen(true); return;
      case 'check-again': void check(); return;
      case 'use-on-device': onUseOnDevice?.(); return;
      case 'done': onDone?.(); return;
      case 'copy-command':
      case 'open-page':
        return;
    }
  };

  const action = view.action;
  const confirming = confirmRestart && action.kind === 'restart-engine';
  const primary = arrived ? null
    : action.kind === 'copy-command'
      ? <EngineCopyCommand primary command={action.command.copy} display={action.command.display} label={action.label} onOutcome={copied}
        hideCommand={commandOnAsk && !commandAsked}>{commandOnAsk && !commandAsked
          ? <button type="button" data-engine-show-command="true" className={ASK_CONTROL_CLASS} onClick={() => setCommandAsked(true)}>{COPY.action.showCommand}</button>
          : null}</EngineCopyCommand>
      : action.kind === 'open-page'
        ? <a className={`${ASK_PRIMARY_CLASS} w-fit`} href={action.href} data-engine-host-mismatch="true">{action.label}</a>
        : action.kind === 'done' && !onDone ? null
          : <button type="button" className={`${view.on && action.kind === 'done' ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS} w-fit`} data-engine-door-action={action.kind}
            aria-disabled={action.busy || (action.kind === 'reconnect' && reconnect?.disabled) || undefined}
            onClick={event => run(action, event)}>{action.busy ? <BusyMark size={14} /> : null}{confirming ? DESKTOP_ENGINE_COPY.restartConfirm : action.label}</button>;
  const setupLines = desktopEngine && !view.on ? desktopSetupLines(desktopEngine) : null;
  const pairingAddress = view.on ? generalImageSessionAddress() : null;
  const dismissButton = onDismiss ? <Tooltip content={ENGINE_CONNECTION_COPY.dismissAriaLabel} side="top"><button type="button" className="focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
    aria-label={ENGINE_CONNECTION_COPY.dismissAriaLabel} onClick={onDismiss}><X size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></Tooltip> : null;
  const quiet = 'focus-ring w-fit rounded text-[12px] text-secondary underline-offset-2 transition-colors duration-150 ease-pro hover:text-primary hover:underline';

  return <div data-engine-door={view.state} data-engine-connection={view.state} className="grid min-w-0 gap-2 text-[11px] leading-4 text-secondary">
    <div className="flex min-w-0 items-center justify-between gap-2">
      <p ref={statusRef} tabIndex={-1} role="status" className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium leading-5 text-primary outline-none">
        <span aria-hidden="true" className="inline-flex h-4 w-4 shrink-0 items-center justify-center"><EngineSignal tone={view.tone} live={view.on} /></span>
        <span className="min-w-0 break-words">{view.headline}</span>
      </p>
      {dismissButton}
    </div>
    {view.about ? <p className="break-words text-[12px] leading-5 text-primary" data-engine-door-about="true">{view.about}</p> : null}
    <p className="break-words text-[12px] leading-5 text-primary" data-engine-door-sentence="true">{confirming ? DESKTOP_ENGINE_COPY.restartStopsRun : view.sentence}</p>
    {view.details.map(line => <p key={line}>{line}</p>)}
    {setupLines ? <div className="grid gap-1" data-desktop-engine-setup={setupLines.kind}>{setupLines.lines.map(line => <p key={line}>{line}</p>)}</div> : null}
    {arrived ? <p role="status" data-engine-door-connected="true" className="flex items-center gap-1.5 text-[12px] font-medium text-primary">
      <Check aria-hidden="true" size={14} strokeWidth={1.5} absoluteStrokeWidth className="text-success animate-pop-in motion-reduce:animate-none" />{COPY.connected}
    </p> : primary}
    {/* An engine asking for its link is already up: the next step is the person's, so the door does not say it waits. */}
    {waiting && !arrived && view.state !== 'proof-required' ? <p role="status" data-engine-door-waiting="true" className="flex items-center gap-1.5">
      <span aria-hidden="true" className="inline-flex h-4 w-4 shrink-0 items-center justify-center"><EngineSignal tone="checking" live={false} /></span>{COPY.waiting}
    </p> : null}
    {!view.on && address ? <details data-engine-door-address="true" data-general-image-address="true" open={addressOpen || undefined} className="min-w-0">
      <summary className="focus-ring inline-flex w-fit cursor-pointer rounded px-1.5 py-0.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary">{addressLabel}</summary>
      <div className="mt-2">{address}</div>
    </details> : null}
    {view.on ? <div className="grid gap-1" data-engine-door-links="true">
      {pairingAddress ? <GeneralImageWorkerCaps pairingAddress={pairingAddress} /> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {accounts ? <button type="button" className={quiet} onClick={() => setAccountsOpen(true)}>{COPY.accounts}</button> : null}
        <button type="button" className={`${quiet} ml-auto`} onClick={() => void generalImageConnection.disconnect()}>{COPY.disconnect}</button>
      </div>
    </div> : setupLines && accounts && action.kind !== 'open-accounts'
      ? <button type="button" className={quiet} onClick={() => setAccountsOpen(true)}>{DESKTOP_ENGINE_COPY.setUpAccounts}</button> : null}
    {!view.on ? <p className="border-t border-border pt-2" data-engine-door-device="true">{COPY.withoutEngine}</p> : null}
    {accountsOpen ? <Suspense fallback={null}><DesktopAccountsDialog host={getPlatformHost()} open onOpenChange={next => {
      if (next) return;
      setAccountsOpen(false);
      void desktopEngineStart.refreshSetup();
    }} /></Suspense> : null}
  </div>;
}

/** Whether the desktop host can show the Accounts dialog (it reports keys or AI tool accounts). */
function canOpenAccounts(): boolean {
  const host = getPlatformHost();
  return Boolean(host.keys) || Boolean(host.accounts);
}

/** The desktop engine's own setup gaps: a failed start for want of a planner, and a sandbox that is not ready. */
function desktopSetupLines(view: DesktopEngineView): { readonly kind: string; readonly lines: readonly string[] } | null {
  const setup = view.setup;
  if (setup === null || setup.runtime === 'missing') return null;
  const lines: string[] = [];
  // A development build that runs the engine from a checkout says where its desktop.json goes (a path, so not the sentence).
  if (view.state === 'not-configured' && setup.runtime === 'repo' && !view.pairingFailed) lines.push(DESKTOP_ENGINE_COPY.notConfiguredWhere);
  const needsAccount = view.state === 'failed' && setup.planner.chosen === null;
  if (needsAccount) lines.push(DESKTOP_ENGINE_COPY.needsAccount);
  if (setup.sandbox !== 'ready') lines.push(SANDBOX_COPY[setup.sandbox]);
  if (lines.length === 0) return null;
  return { kind: needsAccount ? 'needs-account' : setup.sandbox !== 'ready' ? `sandbox-${setup.sandbox}` : 'dev-not-configured', lines };
}

type Measurable = { getBoundingClientRect: () => DOMRect };
/** With no anchor the door opens near the top centre of the window. */
const WINDOW_ANCHOR: Measurable = { getBoundingClientRect: () => new DOMRect(window.innerWidth / 2, 48, 0, 0) };

export interface EngineDoorProps extends Omit<EngineDoorBodyProps, 'onDone'> {
  readonly open: boolean;
  /** The control the door opens from; null opens it near the top of the window. */
  readonly anchor?: HTMLElement | null;
  readonly onClose: () => void;
}

/** The engine door as a popover, anchored to the control that opened it (the chip, a Turn On Engine button, a menu row). */
export function EngineDoor({ open, anchor = null, onClose, ...body }: EngineDoorProps) {
  const statusRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (open) void generalImageConnection.discover(); }, [open]);
  const virtualRef = useMemo(() => ({ current: anchor ?? WINDOW_ANCHOR }), [anchor]);
  return <Popover.Root open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <Popover.Anchor virtualRef={virtualRef} />
    <Popover.Portal>
      <Popover.Content data-automation-workspace-host="true" data-engine-door-popover="true" aria-label={COPY.title} align="end" sideOffset={6} collisionPadding={12}
        className="z-50 grid max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-24px)] overflow-auto rounded-floating border border-border bg-elevated p-3 text-primary [box-shadow:var(--shadow-dialog)]"
        onOpenAutoFocus={event => { event.preventDefault(); statusRef.current?.focus(); }}
        onCloseAutoFocus={event => returnEngineDoorFocus(event, anchor)}>
        <EngineDoorBody {...body} commandOnAsk statusRef={statusRef} onDone={onClose} />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

// One door for the whole app: `openEngineDoor` from any button opens it; `EngineDoorHost` renders it where mounted.
type DoorRequest = Readonly<{ id: number; anchor: HTMLElement | null }>;
let request: DoorRequest | null = null;
let sequence = 0;
let hosts = 0;
let fallbackRoot: Root | null = null;
const doorListeners = new Set<() => void>();
const publishDoor = (next: DoorRequest | null) => { request = next; for (const listener of doorListeners) listener(); };
const subscribeDoor = (listener: () => void) => { doorListeners.add(listener); return () => { doorListeners.delete(listener); }; };
const readDoor = () => request;

/** Opens the engine door anchored to `anchor` (or near the top of the window). Mounts a host the first time if none is. */
export function openEngineDoor(anchor: HTMLElement | null = null): void {
  publishDoor({ id: ++sequence, anchor });
  if (hosts === 0 && fallbackRoot === null && typeof document !== 'undefined') {
    const container = document.createElement('div');
    container.setAttribute('data-automation-workspace-host', 'true');
    container.setAttribute('data-engine-door-host', 'true');
    document.body.append(container);
    fallbackRoot = createRoot(container);
    fallbackRoot.render(<EngineDoorHost />);
  }
}

export function closeEngineDoor(): void { publishDoor(null); }

/** Renders the app's one engine door while `openEngineDoor` has it open. Mount it once; a second host renders nothing. */
export function EngineDoorHost(props: Omit<EngineDoorBodyProps, 'onDone' | 'statusRef'>) {
  const current = useSyncExternalStore(subscribeDoor, readDoor, readDoor);
  const [primary, setPrimary] = useState(false);
  useEffect(() => {
    hosts += 1;
    setPrimary(hosts === 1);
    return () => { hosts -= 1; };
  }, []);
  if (!primary || current === null) return null;
  return <EngineDoor key={current.id} {...props} open anchor={current.anchor} onClose={closeEngineDoor} />;
}
