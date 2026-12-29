import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { generalImageConnection } from './generalImageConnection';
import {
  ENGINE_CONNECTION_COPY as COPY, ENGINE_CONNECTION_STATES, engineConnectionState, engineImageServiceOff, engineNewerModelSentence, engineProviderStateSentence,
  engineMethodRefusalSentence, type EngineConnectionState, type EngineMethodRefusal,
} from './generalImageConnectionCopy';
import { EngineSignal, type EngineConnectionTone } from './EngineSignal';
import { ENGINE_DOOR_COPY } from './engineDoorCopy';
import { EngineDoorSeat } from './engineDoorSeat';

// The fix row's Check Again holds the door's 400 ms too; it reads the constant from here.
export { ENGINE_CHECK_MIN_MS } from './engineDoorCopy';

export { ENGINE_COPY_CONFIRM_MS } from './EngineCopyCommand';
export type { EngineConnectionTone } from './EngineSignal';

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
  /** Kept for callers; the door always shows its one fix, so there is no setup disclosure left to open. */
  readonly setupRequest?: number;
  readonly compact?: boolean;
  readonly variant?: 'header' | 'inline' | 'project';
  readonly methodStatus?: 'checking' | EngineMethodRefusal;
  readonly onUseOnDevice?: () => void;
  readonly onDismiss?: () => void;
}

/**
 * The engine's status where Ask and projects show it. `compact` is the signal and one sentence; `header` is a badge that
 * opens the engine door; every other variant draws the door's body in place. The door decides what to say and which one
 * button to offer (engineDoorView); this keeps the discovery that runs while the surface is active.
 */
export function GeneralImageConnectionStatus({
  working = false, onConnected, active = true, compact = false,
  variant = 'inline', methodStatus, onUseOnDevice, onDismiss,
}: GeneralImageConnectionStatusProps) {
  const state = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);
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

  const placeholder = <p data-engine-door-placeholder="true" className="text-[12px] leading-5 text-secondary">{ENGINE_CONNECTION_STATES[engineConnectionState(state, working || state.working === true)].sentence}</p>;
  const body = <EngineDoorSeat fallback={placeholder} working={working} onConnected={onConnected} methodStatus={methodStatus} statusRef={statusRef} recheckOnFocus={monitoring}
    onUseOnDevice={onUseOnDevice ? () => { setOpen(false); onUseOnDevice(); } : undefined}
    onDismiss={header ? undefined : onDismiss} onDone={header ? () => setOpen(false) : undefined} commandOnAsk={header || undefined} />;

  if (!compact && !header) return variant === 'project' ? body : <div className="px-3 py-1">{body}</div>;

  const phase = methodStatus === 'checking' ? 'checking' : engineConnectionState(state, working || state.working === true);
  const methodRefusal = (phase === 'connected' || phase === 'runtime-unavailable') && methodStatus !== 'checking' ? methodStatus : undefined;
  const info = ENGINE_CONNECTION_STATES[phase];
  // A ready engine whose provider reported a limit (quota, busy) says so; gating stays with the phase.
  const providerSentence = phase === 'provider-limited' || phase === 'connected' || phase === 'working' ? engineProviderStateSentence(state.worker) : null;
  const newerModelSentence = phase === 'connected' ? engineNewerModelSentence(state.worker) : null;
  const sentence = methodRefusal ? engineMethodRefusalSentence(methodRefusal)
    : methodStatus === 'checking' && state.phase === 'connected' ? COPY.methodChecking : providerSentence ?? newerModelSentence ?? info.sentence;
  const imageServiceOff = phase === 'connected' && methodStatus === undefined && engineImageServiceOff(state);
  // Three looks for thirteen states, drawn as a small signal glyph: ready (success hue, never Ask's orange, which reads as
  // an error at this size), needs action (warning hue) and checking (muted, lighting in turn). Hovering the dot reads the status sentence.
  const tone = engineConnectionTone(phase, methodRefusal !== undefined);
  const dotTitle = imageServiceOff ? `${sentence} ${COPY.imageServiceOff}` : sentence;
  const dot = <Tooltip content={dotTitle} side="top"><span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
    {/* The header badge checks nothing until it is opened: its resting "checking" is a still glyph, never a loop. */}
    <EngineSignal tone={tone} live={info.live && !methodRefusal} still={header && !checked && state.phase === 'checking'} />
  </span></Tooltip>;

  if (compact) {
    // A ready engine is the dot alone; its sentence stays for assistive technology and in the dot's tooltip. A working
    // engine is the dot as well: the engine panel's step rail already says what it is doing.
    const sentenceHidden = (phase === 'connected' || phase === 'working') && sentence === info.sentence;
    return <div className="px-3 py-1"><div data-engine-connection={phase} className="grid gap-2 text-[11px] leading-4 text-secondary">
      <p ref={statusRef} tabIndex={-1} role="status" className="flex min-w-0 items-center gap-1.5 outline-none" aria-description={imageServiceOff ? COPY.imageServiceOff : undefined}>
        {dot}<Tooltip content={dotTitle} side="top"><span className={sentenceHidden ? 'sr-only' : 'break-words'}>{sentence}</span></Tooltip>
      </p>
    </div></div>;
  }

  const label = !checked && phase === 'checking' ? COPY.idle : info.label;
  const badgeClass = 'focus-ring inline-flex h-7 min-w-[108px] max-w-full shrink-0 items-center justify-center gap-1.5 rounded px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary';
  return <Popover.Root open={open} onOpenChange={next => {
    setOpen(next);
    if (next) { setChecked(true); void generalImageConnection.discover(); }
  }}>
    <Popover.Trigger type="button" data-engine-status-badge className={badgeClass}>{dot}<span aria-live="polite">{label}</span></Popover.Trigger>
    <Popover.Portal>
      <Popover.Content data-automation-workspace-host="true" align="end" aria-label={ENGINE_DOOR_COPY.title} sideOffset={5} collisionPadding={12}
        className="z-dialog grid max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-24px)] overflow-auto rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating"
        onOpenAutoFocus={event => { event.preventDefault(); statusRef.current?.focus(); }}>
        {body}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
