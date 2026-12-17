import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { generalImageMoney } from './generalImageMoney';
import { generalImageModelMoney } from './generalImageSetupCopy';
import type { GeneralImageFollowupState, GeneralImageFollowups as Followups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as ENGINE_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_FOLLOWUP_CAUSE_COPY as CAUSE_COPY, generalImageFollowupCauseLine, isGeneralImageFollowupRouteCause } from './generalImageFollowupCauseCopy';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';

/**
 * The engine's word on whether a further image-service pass can run for this request. Until the follow-up snapshot
 * carries it (optional today), the paid fix offers stay hidden: an offer the engine has not admitted is a dead end.
 */
export type GeneralImageFollowupOfferState = GeneralImageFollowupState & { readonly imageRouteAvailable?: boolean };

export function GeneralImageFollowups({
  session,
  keptUndone = false,
  paidHoldSummary = null,
  imageSpentMicros = null,
  framed = false,
}: Readonly<{ session: Followups; keptUndone?: boolean; paidHoldSummary?: string | null; imageSpentMicros?: number | null; framed?: boolean }>) {
  const state: GeneralImageFollowupOfferState = session.snapshot();
  const strengthDraft = useStrengthDraft(session, state.busy);
  if (!state.count) return null;
  const routeOffered = state.imageRouteAvailable === true;
  const contextual = /\b(remove|erase|clean up)\b/iu.test(state.goal) ? COPY.removal
    : /\b(replace|change|swap)\b[^.!?;]*\bbackground\b/iu.test(state.goal) ? COPY.background
      : /\b(add|adjust|soften|relight|brighten)\b[^.!?;]*\b(light|lighting|sunlight|rays|beams)\b|\brelight\b/iu.test(state.goal) ? COPY.lighting : COPY.detail;
  // A pass that gave nothing keepable says why from the engine's closed cause on the snapshot. A closed image route
  // is not helped by rewording, so it gets no "try another way"; an unknown or absent cause adds no reason at all.
  const cause = state.failureCause;
  const causeLine = cause === undefined ? null : generalImageFollowupCauseLine(cause);
  const failedNotice = cause === undefined ? state.notice
    : causeLine === null ? state.notice
      : `${causeLine} ${isGeneralImageFollowupRouteCause(cause) ? CAUSE_COPY.stillHere : COPY.unsupportedNext}`;
  const notice = keptUndone && state.notice === COPY.kept ? null : state.notice === COPY.unsupported ? failedNotice : state.notice;
  const strengthAvailable = state.strengthAvailable ?? !framed;
  // On a lone first step the strip and Undo only lead back to the original, so they wait; they return
  // once there is a second step or the person has stepped back (for example by typing "undo that"),
  // which keeps Step 1 one click away.
  const loneStepShown = state.count < 2 && state.selected === state.count;
  const chips = [contextual, ...(strengthAvailable ? [COPY.less] : []), COPY.retry, ...(loneStepShown ? [] : [COPY.undo])];
  return <section data-general-image-followups="true" aria-label={COPY.followup} className="grid gap-2 border-t border-border pt-2">
    {loneStepShown ? null : <div role="group" aria-label={COPY.steps} className="flex items-center gap-1 overflow-x-auto pb-1">
      {Array.from({ length: state.count + 1 }, (_, index) => <span key={index} className="flex shrink-0 items-center gap-1">
        {index > 0 ? <span aria-hidden="true" className="text-secondary">{COPY.stepArrow}</span> : null}
        <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 ${state.selected === index ? 'border-action-border bg-accent-surface' : ''}`} aria-pressed={state.selected === index} disabled={state.busy} onClick={() => session.select(index)}>{index === 0 ? COPY.original : COPY.step(index)}</button>
      </span>)}
    </div>}
    {strengthAvailable ? <div className="grid gap-1 text-[12px] text-primary">
      <div className="flex items-center justify-between gap-2"><span>{COPY.strength}</span>
        <span aria-hidden="true" data-general-image-strength-value="true" className="numeric text-[11px] tabular-nums text-secondary">{`${String(strengthDraft.value ?? Math.round(state.strength * 100))}%`}</span></div>
      <StrengthDose label={COPY.strength} value={strengthDraft.value ?? Math.round(state.strength * 100)} disabled={(state.busy && strengthDraft.value === null) || state.selected === 0}
        onChange={strengthDraft.change} onCommit={strengthDraft.release} />
    </div> : null}
    {routeOffered ? <>
      <GeneralImagePaidHoldDisclosure entry="followup-chips" summary={paidHoldSummary ? ENGINE_COPY.possibleFollowupHold(paidHoldSummary) : null} />
      <div className="grid grid-cols-2 gap-1">
        {chips.map(text => <button key={text} type="button" className={`${ASK_CONTROL_CLASS} min-h-9 px-2 py-1`} disabled={state.busy} onClick={() => void session.send(text)}>{text}</button>)}
      </div>
      <p className="text-[11px] leading-4 text-secondary">{COPY.cost(generalImageModelMoney(state.remainingModelCostMicros, 'left'), generalImageModelMoney(state.remainingImageCostMicros, 'left'))}
        {imageSpentMicros === null ? null : <span data-general-image-spent="true">{imageSpentMicros > 0 ? ` · ${generalImageMoney(imageSpentMicros)} charged so far` : ' · nothing charged yet'}</span>}</p>
    </> : null}
    {notice ? <p role="status" className="text-[12px] leading-5 text-primary">{notice}</p> : null}
  </section>;
}

/**
 * The Strength slider keeps the dragged value locally and sends it once, on release. Sending every tick made the
 * first tick busy the session, which then ignored the rest and disabled the slider mid-drag, so the value released
 * at was lost. A release while the session is busy is held and sent when it is free; the draft shows until then.
 */
function useStrengthDraft(session: Followups, busy: boolean) {
  const [value, setValue] = useState(null as number | null);
  const unsent = useRef(null as number | null);
  const queued = useRef(null as number | null);
  const inFlight = useRef(false);
  const settle = useCallback(() => {
    if (inFlight.current || session.snapshot().busy) return;
    const next = queued.current;
    if (next === null) { if (unsent.current === null) setValue(null); return; }
    queued.current = null;
    inFlight.current = true;
    const done = () => { inFlight.current = false; settle(); };
    Promise.resolve(session.strength(next / 100)).then(done, done);
  }, [session]);
  useEffect(() => { if (!busy) settle(); }, [busy, settle]);
  const change = useCallback((next: number) => { unsent.current = next; setValue(next); }, []);
  const release = useCallback(() => {
    if (unsent.current === null) return;
    queued.current = unsent.current;
    unsent.current = null;
    settle();
  }, [settle]);
  return { value, change, release };
}

const DOSE_MAX = 100;
const DOSE_KEYS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };
/** The four-point Ask spark on its 16-unit grid, the same path as the Ask strength thumb. */
const SPARK_PATH = 'M8 2.25Q8.9 7.1 13.75 8Q8.9 8.9 8 13.75Q7.1 8.9 2.25 8Q7.1 7.1 8 2.25Z';

const clampDose = (value: number): number => Math.min(DOSE_MAX, Math.max(0, Math.round(value)));

/** The spark grows a little with its distance from 100 (0.9 at rest up to 1.2 at 0); still under reduced motion. */
export function strengthThumbScale(value: number): number {
  return Math.round((0.9 + 0.3 * (1 - clampDose(value) / DOSE_MAX)) * 1000) / 1000;
}

function useStillMotion(): boolean {
  const query = () => { try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null; } catch { return null; } };
  const [still, setStill] = useState(() => query()?.matches === true);
  useEffect(() => {
    const list = query();
    if (!list?.addEventListener) return undefined;
    const change = () => setStill(list.matches);
    list.addEventListener('change', change);
    return () => list.removeEventListener('change', change);
  }, []);
  return still;
}

/**
 * The Ask dose track for a follow-up's strength (0 to 100): a fine neutral line with a notch at 100 % ("as made"),
 * a muted Ask fill that grows from that notch back to the thumb, and the Ask spark as the thumb. One role="slider";
 * it changes on every step or drag move and releases (sends) on key release or pointer up, as the kit slider did.
 */
function StrengthDose({ label, value, disabled, onChange, onCommit }: Readonly<{
  label: string; value: number; disabled: boolean; onChange: (value: number) => void; onCommit: () => void;
}>) {
  const still = useStillMotion();
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef(null as number | null);
  const [held, setHeld] = useState(false);
  const clamped = clampDose(value);
  const scale = still ? 1 : strengthThumbScale(clamped);
  const fractionAt = (clientX: number): number | null => {
    const rect = track.current?.getBoundingClientRect();
    return rect && rect.width > 0 ? (clientX - rect.left) / rect.width : null;
  };
  const dragTo = (clientX: number) => { const fraction = fractionAt(clientX); if (fraction !== null) onChange(clampDose(fraction * DOSE_MAX)); };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button > 0) return;
    drag.current = event.pointerId; setHeld(true);
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* a synthetic pointer has no capture */ }
    dragTo(event.clientX);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => { if (drag.current === event.pointerId) dragTo(event.clientX); };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current !== event.pointerId) return;
    drag.current = null; setHeld(false);
    onCommit();
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? DOSE_MAX : DOSE_KEYS[event.key] === undefined ? null : clampDose(clamped + DOSE_KEYS[event.key]!);
    if (next === null) return;
    event.preventDefault(); event.stopPropagation();
    if (!disabled) onChange(next);
  };
  const keyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || !(event.key in DOSE_KEYS || event.key === 'Home' || event.key === 'End')) return;
    onCommit();
  };
  return <div role="slider" tabIndex={disabled ? -1 : 0} aria-label={label} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={DOSE_MAX} aria-valuenow={clamped}
    aria-valuetext={`${String(clamped)}%`} aria-disabled={disabled ? true : undefined} data-disabled={disabled ? '' : undefined} data-general-image-dose="true" data-held={held || undefined}
    className={`focus-ring relative h-6 w-full touch-none select-none rounded-full px-2 [@media(pointer:coarse)]:h-10 ${disabled ? 'cursor-not-allowed opacity-40' : 'cursor-ew-resize'}`}
    onKeyDown={keyDown} onKeyUp={keyUp} onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
    <div ref={track} aria-hidden="true" className="pointer-events-none absolute inset-x-2 inset-y-0 text-secondary">
      <span data-general-image-dose-track="true" className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-[var(--control-track)]" />
      {clamped < DOSE_MAX ? <span data-general-image-dose-fill="less" className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full"
        style={{ left: `${String(clamped)}%`, width: `${String(DOSE_MAX - clamped)}%`, background: 'var(--ask-action)', opacity: 0.45 }} /> : null}
      <span data-general-image-dose-detent="true" className="absolute right-0 top-1/2 h-2.5 w-[1.5px] -translate-y-1/2 rounded-full bg-current opacity-70" />
      <svg data-general-image-dose-thumb="true" data-dose-scale={scale} width="16" height="16" viewBox="0 0 16 16" overflow="visible" className="absolute top-1/2"
        style={{ left: `${String(clamped)}%`, marginLeft: -8, marginTop: -8, transform: `scale(${String(scale)})`, transition: still || held ? 'none' : 'transform 160ms cubic-bezier(0.2, 0, 0, 1)' }}>
        <path d={SPARK_PATH} fill="var(--ask)" stroke="var(--ask)" strokeWidth={1.5} strokeLinejoin="round" />
      </svg>
    </div>
  </div>;
}
