import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { generalImageMoney } from './generalImageMoney';
import { generalImageModelMoney } from './generalImageSetupCopy';
import type { GeneralImageFollowupState, GeneralImageFollowups as Followups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { ASK_CHIP_CLASS } from '@/ui/automation/agentRun/creative/partner/askConversationStyle';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { GENERAL_IMAGE_COPY as ENGINE_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_FOLLOWUP_CAUSE_COPY as CAUSE_COPY, generalImageFollowupCauseLine, isGeneralImageFollowupRouteCause } from './generalImageFollowupCauseCopy';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';
import { GeneralImageStepRail, generalImageStepRailHidden } from './GeneralImageStepRail';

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
  const loneStepShown = generalImageStepRailHidden(state.count, state.selected);
  const chips = [contextual, ...(strengthAvailable ? [COPY.less] : []), COPY.retry, ...(loneStepShown ? [] : [COPY.undo])];
  return <section data-general-image-followups="true" aria-label={COPY.followup} className="grid gap-2 border-t border-border pt-2">
    <GeneralImageStepRail count={state.count} selected={state.selected} busy={state.busy} onSelect={index => session.select(index)} />
    {strengthAvailable ? <div className="grid gap-1 text-[12px] text-primary">
      <div className="flex items-center justify-between gap-2"><span>{COPY.strength}</span>
        <span aria-hidden="true" data-general-image-strength-value="true" className="numeric text-[11px] tabular-nums text-secondary">{`${String(strengthDraft.value ?? Math.round(state.strength * 100))}%`}</span></div>
      <StrengthDose label={COPY.strength} value={strengthDraft.value ?? Math.round(state.strength * 100)} disabled={(state.busy && strengthDraft.value === null) || state.selected === 0}
        onChange={strengthDraft.change} onCommit={strengthDraft.release} />
    </div> : null}
    {routeOffered ? <>
      <GeneralImagePaidHoldDisclosure entry="followup-chips" summary={paidHoldSummary ? ENGINE_COPY.possibleFollowupHold(paidHoldSummary) : null} />
      <div data-general-image-followup-chips="true" className="flex flex-wrap gap-1.5">
        {chips.map(text => <button key={text} type="button" className={`${ASK_CHIP_CLASS} group gap-1.5${text === COPY.retry || text === COPY.undo ? ' pl-2.5' : ''}`} disabled={state.busy} onClick={() => void session.send(text)}>
          {text === COPY.retry ? <AgainArcGlyph /> : text === COPY.undo ? <ReturnArrowGlyph /> : null}{text}</button>)}
      </div>
      <p className="text-[11px] leading-4 text-secondary">{COPY.cost(generalImageModelMoney(state.remainingModelCostMicros, 'left'), generalImageModelMoney(state.remainingImageCostMicros, 'left'))}
        {imageSpentMicros === null ? null : <span data-general-image-spent="true">{imageSpentMicros > 0 ? ` · ${generalImageMoney(imageSpentMicros)} charged so far` : ' · nothing charged yet'}</span>}</p>
    </> : null}
    <FollowupNotice text={notice} />
  </section>;
}

/** 12 px glyph stroke on the 16-unit grid: 1.25 screen px. */
const GLYPH_12_STROKE = 1.25 * 16 / 12;

/** "Try again": the shared again arc with the corner spark as its head; the spark turns on hover or focus of the chip. */
function AgainArcGlyph() {
  return <svg data-ask-glyph="again" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={GLYPH_12_STROKE}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="shrink-0">
    <path d="M7.25 4.25A4.75 4.75 0 1 0 11.98 9.41" />
    <path d="M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z" fill="currentColor" strokeWidth={0.75}
      className="origin-center transition-transform duration-[240ms] ease-[var(--ease-out)] [transform-box:fill-box] motion-reduce:transition-none motion-safe:group-hover:rotate-45 motion-safe:group-focus-visible:rotate-45" />
  </svg>;
}

/** "Undo that": the shared return arrow. */
function ReturnArrowGlyph() {
  return <svg data-ask-glyph="return" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={GLYPH_12_STROKE}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="shrink-0">
    <path d="M4.2 6.2H9.6a3.4 3.4 0 0 1 0 6.8H6.4" />
    <path d="M6.6 3.8L4.2 6.2L6.6 8.6" />
  </svg>;
}

/**
 * The follow-up's status line. It fades up over 120 ms when its words change, as an Ask reply row does; a line already
 * on screen when the panel mounts is simply there, and nothing moves under reduced motion.
 */
function FollowupNotice({ text }: Readonly<{ text: string | null }>) {
  const still = useStillMotion();
  const line = useRef<HTMLParagraphElement>(null);
  const shown = useRef(text);
  useLayoutEffect(() => {
    if (text === shown.current) return;
    shown.current = text;
    const node = line.current;
    if (!node || still || typeof node.animate !== 'function') return;
    node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.exit, easing: MOTION_EASE.out });
  }, [text, still]);
  return text ? <p ref={line} role="status" className="text-[12px] leading-5 text-primary">{text}</p> : null;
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
 * an Ask fill from 0 to the thumb, and the Ask spark as the thumb. One role="slider";
 * it changes on every step or drag move and releases (sends) on key release or pointer up, as the kit slider did.
 * Not restyled yet; the look to match is `AskDoseTrack` in creative/partner/AskStrength.tsx.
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
      {clamped > 0 ? <span data-general-image-dose-fill="made" className="absolute left-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full"
        style={{ width: `${String(clamped)}%`, background: 'var(--ask-action)' }} /> : null}
      <span data-general-image-dose-detent="true" className="absolute right-0 top-1/2 h-2.5 w-[1.5px] -translate-y-1/2 rounded-full bg-current opacity-70" />
      <svg data-general-image-dose-thumb="true" data-dose-scale={scale} width="16" height="16" viewBox="0 0 16 16" overflow="visible" className="absolute top-1/2"
        style={{ left: `${String(clamped)}%`, marginLeft: -8, marginTop: -8, transform: `scale(${String(scale)})`, transition: still || held ? 'none' : `transform ${String(MOTION_MS.swap)}ms ${MOTION_EASE.out}` }}>
        <path d={SPARK_PATH} fill="var(--ask)" stroke="var(--ask)" strokeWidth={1.5} strokeLinejoin="round" />
      </svg>
    </div>
  </div>;
}
