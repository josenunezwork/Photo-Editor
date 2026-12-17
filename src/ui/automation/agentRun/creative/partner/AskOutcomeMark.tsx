import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_REFUSAL_COPY } from './askCopy';

/** Local copy of the motion tokens this file uses; the shared motion module replaces it. */
const MO = { swap: 160, enter: 240, arrive: 320, tick: 220, tempo: 2400 } as const;
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';

/** What a request that ended without a draft is telling the person: it was stopped, it is worth sending again, Ask cannot do it, or it waits on them. */
export type AskOutcomeKind = 'stopped' | 'retry' | 'cannot' | 'needs-you' | 'note';

export const ASK_OUTCOME_KINDS: readonly AskOutcomeKind[] = ['stopped', 'retry', 'cannot', 'needs-you', 'note'];

export function askOutcomeKindForRefusal(refusal: CreativeAssignmentRefusalV1 | null | undefined): AskOutcomeKind {
  if (refusal === null || refusal === undefined) return 'note';
  if (refusal === 'cancelled') return 'stopped';
  if (refusal === 'provider-unavailable' || refusal === 'internal-failure') return 'retry';
  if (refusal === 'unsupported' || refusal === 'invalid-plan' || refusal === 'mark-removal-not-isolated') return 'cannot';
  if (refusal.startsWith('needs-') || refusal.startsWith('stale-') || refusal === 'permission-required') return 'needs-you';
  return 'note';
}

const REFUSAL_BY_LINE: ReadonlyMap<string, CreativeAssignmentRefusalV1> = new Map(
  // Reversed so that, where two reasons share one sentence, the first one in the table wins.
  (Object.entries(ASK_REFUSAL_COPY) as [CreativeAssignmentRefusalV1, string][]).reverse().map(([refusal, line]) => [line, refusal]),
);

/**
 * The kind of an outcome line, read back from the closed refusal table. A line the table does not hold word for
 * word (a stage line, a line reworded for a marked area) is a plain note: a wrong glyph is worse than a neutral one.
 */
export function askOutcomeKind(line: string | null | undefined): AskOutcomeKind {
  return askOutcomeKindForRefusal(line ? REFUSAL_BY_LINE.get(line) : null);
}

const SIZE = 14;
/** 1.5 screen px at 14 px on the 16-unit grid. */
const STROKE = 1.5 * 16 / SIZE;
const SPARK_FULL = 'M8 2.25Q8.9 7.1 13.75 8Q8.9 8.9 8 13.75Q7.1 8.9 2.25 8Q7.1 7.1 8 2.25Z';
const SPARK_CORNER = 'M12 1.5Q12.39 3.61 14.5 4Q12.39 4.39 12 6.5Q11.61 4.39 9.5 4Q11.61 3.61 12 1.5Z';
const AGAIN_ARC = 'M7.25 4.25A4.75 4.75 0 1 0 11.98 9.41';
const TICK = 'M5.2 8.3l2 2 3.6-4';
const RING = <circle cx="8" cy="8" r="5.75" />;

function glyph(kind: AskOutcomeKind): ReactNode {
  switch (kind) {
    case 'stopped': return <>{RING}<rect x="5.75" y="5.75" width="4.5" height="4.5" rx="1.25" fill="currentColor" stroke="none" /></>;
    case 'retry': return <><path d={AGAIN_ARC} /><path d={SPARK_CORNER} fill="currentColor" strokeWidth={0.75} /></>;
    case 'cannot': return <path d={SPARK_FULL} strokeDasharray="1.6 2.2" />;
    case 'needs-you': return <>{RING}<path d="M8 4.9V8.4" /><circle cx="8" cy="10.9" r="0.9" fill="currentColor" stroke="none" /></>;
    case 'note': return RING;
  }
}

/** The still 14 px glyph for an outcome. Decorative: the sentence beside it carries the meaning, and the caller sets the colour. */
export function AskOutcomeMark({ kind }: Readonly<{ kind: AskOutcomeKind }>) {
  return <svg data-ask-outcome-mark={kind} viewBox="0 0 16 16" width={SIZE} height={SIZE} aria-hidden="true" focusable="false" className="block overflow-visible"
    fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round">{glyph(kind)}</svg>;
}

/** The engine is reachable again: the shared ring and tick. `draw` plays the tick drawing itself once. */
export function AskAvailableMark({ draw = false }: Readonly<{ draw?: boolean }>) {
  const tick = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const path = tick.current;
    if (!draw || !path || motionStill() || typeof path.animate !== 'function') return;
    path.animate([{ strokeDasharray: '1', strokeDashoffset: 1, opacity: 0 }, { strokeDasharray: '1', strokeDashoffset: 0.85, opacity: 1, offset: 0.15 },
      { strokeDasharray: '1', strokeDashoffset: 0, opacity: 1 }], { duration: MO.tick, easing: EASE_OUT });
  }, [draw]);
  return <svg data-ask-available-mark="true" viewBox="0 0 16 16" width={SIZE} height={SIZE} aria-hidden="true" focusable="false" className="block overflow-visible"
    fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round">{RING}<path ref={tick} d={TICK} pathLength={1} /></svg>;
}

/** Read when a motion is about to start, so a preference changed mid-session is honoured without a render. */
export function motionStill(): boolean {
  try { return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** One swell to 1.06 and back: the host of a confirm tick. */
export function playAskConfirmSwell(host: HTMLElement | null): void {
  if (!host || motionStill() || typeof host.animate !== 'function') return;
  host.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: MO.arrive, easing: EASE_OUT });
}

/** A sentence replaced in place fades up over the swap token. */
export function playAskSwapFade(line: HTMLElement | null): void {
  if (!line || motionStill() || typeof line.animate !== 'function') return;
  line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MO.swap, easing: EASE_OUT });
}

type RetryPhase = 'still' | 'turning' | 'working';

/**
 * What the outcome row's mark does when Try Again is pressed. The chip belongs to the caller of the row, so the
 * row listens in the capture phase for a press on `[data-ask-outcome-retry]` and never stops it: sending is
 * the chip's own handler, untouched. A chip that is `aria-disabled` sends nothing, so the mark does not move.
 */
export function useAskOutcomeRetry(line: string) {
  // Held against the line it was pressed for: a different outcome line starts with its own still mark.
  const [pressed, setPressed] = useState<Readonly<{ line: string; phase: RetryPhase }> | null>(null);
  const phase: RetryPhase = pressed?.line === line ? pressed.phase : 'still';
  const onClickCapture = useCallback((event: MouseEvent<HTMLElement>) => {
    const chip = event.target instanceof Element ? event.target.closest('[data-ask-outcome-retry]') : null;
    if (!chip || !event.currentTarget.contains(chip) || chip.getAttribute('aria-disabled') === 'true') return;
    setPressed(now => now?.line === line ? now : { line, phase: motionStill() ? 'working' : 'turning' });
  }, [line]);
  const onTurned = useCallback(() => {
    setPressed(now => now?.line === line && now.phase === 'turning' ? { line, phase: 'working' } : now);
  }, [line]);
  // A send that is refused leaves this row on screen with nothing running; the working mark must not claim otherwise.
  useEffect(() => {
    if (phase !== 'working') return undefined;
    const timer = window.setTimeout(() => { setPressed(null); }, MO.tempo);
    return () => { window.clearTimeout(timer); };
  }, [phase]);
  return { phase, onClickCapture, onTurned };
}

/**
 * The 14 px seat at the start of an outcome line, where the working mark stood. The still glyph scales and fades
 * in once when the line is new (`reveal`); after Try Again it turns once and gives the seat to `working`.
 * Under reduced motion, and where Web Animations is absent, every state is simply shown.
 */
export function AskOutcomeSeat({ kind, reveal, phase = 'still', onTurned, working = null }: Readonly<{ kind: AskOutcomeKind; reveal: boolean;
  phase?: RetryPhase; onTurned?: () => void; working?: ReactNode }>) {
  const seat = useRef<HTMLSpanElement>(null);
  const revealAtMount = useRef(reveal);
  useLayoutEffect(() => {
    const element = seat.current;
    if (!revealAtMount.current || !element || motionStill() || typeof element.animate !== 'function') return;
    element.animate([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }], { duration: MO.enter, easing: EASE_OUT });
  }, []);
  useLayoutEffect(() => {
    if (phase !== 'turning') return undefined;
    const element = seat.current;
    if (!element || motionStill() || typeof element.animate !== 'function') { onTurned?.(); return undefined; }
    const turn = element.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: MO.arrive, easing: EASE_OUT });
    turn.onfinish = () => { onTurned?.(); };
    return () => { turn.onfinish = null; turn.cancel(); };
  }, [phase, onTurned]);
  const shown = phase === 'working' && working !== null;
  return <span ref={seat} data-ask-outcome-seat={shown ? 'working' : phase === 'turning' ? 'turning' : 'still'}
    className="mt-[3px] inline-flex h-[14px] w-[14px] shrink-0 text-secondary">{shown ? working : <AskOutcomeMark kind={kind} />}</span>;
}
