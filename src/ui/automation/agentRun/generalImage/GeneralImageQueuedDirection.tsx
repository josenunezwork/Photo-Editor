import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GeneralImageTaskPhase, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { MOTION_EASE, MOTION_EXIT_DROP_PX, MOTION_LOOP_DUR, MOTION_MS, MOTION_RISE_PX, useSvgLoopsPauseWhenHidden } from '@/ui/primitives/motion';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { generalImageRailStep } from './generalImageStageTiming';
import { ASK_TICK_PATH } from '@/ui/primitives/askSpark';

/** How long a taken follow-up stays in view, ticked, before it folds away. */
export const QUEUED_DIRECTION_TAKEN_MS = 900;

const RUNNING_PHASES: ReadonlySet<GeneralImageTaskPhase> = new Set(['planning', 'experimenting', 'reviewing', 'held']);

type HandOverView = Pick<GeneralImageTaskView, 'taskId' | 'phase' | 'pendingDirection' | 'journal'>;

/** The row's last-seen queued direction: what `queuedDirectionHandOver` compares the next view against. */
export interface QueuedDirectionSeen { readonly taskId: string | null; readonly text: string; readonly queuedAt: number }

/**
 * What the row does when the view changes: `shown` while a direction waits, `taken` when it left the queue because the
 * request took it up, `leave` when it left any other way (withdrawn, stopped, a new task), `none` when nothing waited.
 * Taken needs a `direction-delivered` journal entry no older than the queued one, or, since the controller clears a
 * queued direction mid-run only when it applies it (consumePendingDirection), the queue emptying while the same task is
 * still running without a Withdraw from this row; the panel's "with your direction" label reads the queue the same way.
 */
export function queuedDirectionHandOver(prev: QueuedDirectionSeen | null, view: HandOverView | null, withdrawn = false): 'none' | 'shown' | 'taken' | 'leave' {
  if (view?.pendingDirection) return 'shown';
  if (!prev) return 'none';
  if (withdrawn || !view || view.taskId === null || view.taskId !== prev.taskId) return 'leave';
  if (view.journal.some(entry => entry.event === 'direction-delivered' && entry.taskId === view.taskId && entry.at >= prev.queuedAt)) return 'taken';
  return RUNNING_PHASES.has(view.phase) ? 'taken' : 'leave';
}

type CaptionView = Parameters<typeof generalImageRailStep>[0];

/** When the queued words will count, read from the step the request is in now. */
export function queuedDirectionCaption(view: CaptionView | null): string {
  if (view?.phase === 'held') return ACTION_COPY.queuedOnContinue;
  const step = view ? generalImageRailStep(view) : null;
  if (step === 'painting' || step === 'checking') return ACTION_COPY.queuedWaitingForDraft;
  if (step === 'reading' || step === 'planning') return ACTION_COPY.queuedWithFirstDraft;
  return COPY.directionAppliesNext;
}

const STROKE = 1.5 * 16 / 14;

/** "Next in line": a dot waiting, an arrow, and the bar of the draft boundary it goes in at. */
function NextInLineGlyph({ still }: { readonly still: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  useSvgLoopsPauseWhenHidden(svg, !still);
  return <svg ref={svg} data-general-image-queued-glyph="waiting" width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <circle cx="3.75" cy="8" r="1.5" fill="currentColor" stroke="none">
      {still ? null : <animate attributeName="opacity" values="1;0.5;1" dur={MOTION_LOOP_DUR.tempo} repeatCount="indefinite" calcMode="spline" keyTimes="0;0.5;1" keySplines="0.2 0 0 1;0.2 0 0 1" />}
    </circle>
    <path d="M6.5 8H11" />
    <path d="M9.25 6.25L11 8L9.25 9.75" />
    <path d="M13.25 4.5V11.5" />
  </svg>;
}

/** The shared tick, drawn once over 220 ms unless motion is reduced. */
function TakenGlyph({ still }: { readonly still: boolean }) {
  return <svg data-general-image-queued-glyph="taken" width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={ASK_TICK_PATH} {...(still ? {} : { pathLength: 1, strokeDasharray: 1, strokeDashoffset: 0 })}>
      {still ? null : <animate attributeName="stroke-dashoffset" from="1" to="0" dur={`${MOTION_MS.tick}ms`} fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.2 0 0 1" />}
    </path>
  </svg>;
}

function play(element: Element | null, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
  if (!element || typeof element.animate !== 'function' || (typeof document !== 'undefined' && document.hidden)) return;
  element.animate(keyframes, options);
}

/**
 * A follow-up typed while the request works: the person's words as the next thing in line, when they will count, and
 * Withdraw. When the request takes them up the row ticks, says so, and folds away; withdrawn or stopped, it leaves at once.
 */
export function GeneralImageQueuedDirection(props: { readonly view: GeneralImageTaskView | null; readonly fenced: boolean; readonly onWithdraw: () => void }) {
  const { view } = props;
  const still = usePrefersReducedMotion();
  const pending = view?.pendingDirection ?? null;
  const seen = useRef<QueuedDirectionSeen | null>(null);
  const withdrawn = useRef(false);
  const [taken, setTaken] = useState<string | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const glyphRef = useRef<HTMLSpanElement>(null);
  const shownText = useRef<string | null>(null);

  useLayoutEffect(() => {
    const previous = seen.current;
    const next = queuedDirectionHandOver(previous, view, withdrawn.current);
    seen.current = pending ? { taskId: view?.taskId ?? null, text: pending.text, queuedAt: pending.queuedAt } : null;
    if (next === 'shown') {
      if (!previous) withdrawn.current = false;
      setTaken(null);
    } else if (next === 'taken' && previous) {
      setTaken(previous.text);
    } else if (next === 'leave') {
      withdrawn.current = false;
      setTaken(null);
    }
  }, [view, pending]);

  useEffect(() => {
    if (taken === null) return;
    if (!still) play(glyphRef.current, [{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: MOTION_MS.arrive, easing: MOTION_EASE.ai });
    let leave: number | undefined;
    const hold = window.setTimeout(() => {
      if (still) { setTaken(null); return; }
      play(rowRef.current, [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: `translateY(${MOTION_EXIT_DROP_PX}px)` }], { duration: MOTION_MS.exit, easing: MOTION_EASE.in, fill: 'forwards' });
      leave = window.setTimeout(() => setTaken(null), MOTION_MS.exit);
    }, QUEUED_DIRECTION_TAKEN_MS);
    return () => { window.clearTimeout(hold); if (leave !== undefined) window.clearTimeout(leave); };
  }, [taken, still]);

  const text = pending?.text ?? taken;
  const visible = text !== null;

  useLayoutEffect(() => {
    const before = shownText.current;
    shownText.current = text;
    if (still || text === null) return;
    if (before === null) {
      play(rowRef.current, [{ opacity: 0, transform: `translateY(${MOTION_RISE_PX}px)` }, { opacity: 1, transform: 'translateY(0)' }], { duration: MOTION_MS.enter, easing: MOTION_EASE.out });
    } else if (before !== text) {
      play(textRef.current, [{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
    }
  }, [text, still]);

  if (!visible) return null;
  const isTaken = pending === null;
  return <div ref={rowRef} data-general-image-queued-direction={isTaken ? 'taken' : 'waiting'} className="grid min-h-8 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded bg-panel-raised py-1.5 pl-2.5 pr-1.5 [@media(pointer:coarse)]:min-h-11">
    <span ref={glyphRef} className={`inline-flex h-4 w-4 items-center justify-center ${isTaken ? 'text-success' : 'text-secondary'}`}>
      {isTaken ? <TakenGlyph still={still} /> : <NextInLineGlyph still={still} />}
    </span>
    <span className="grid min-w-0">
      <span ref={textRef} title={text} className="line-clamp-2 break-words text-[12px] leading-4 text-primary">{text}</span>
      <span data-general-image-direction-applies="true" className="text-[11px] leading-4 text-secondary">{isTaken ? ACTION_COPY.queuedTaken : queuedDirectionCaption(view)}</span>
      <span role="status" className="sr-only">{isTaken ? ACTION_COPY.queuedTaken : ''}</span>
    </span>
    <button type="button" className={`focus-ring min-h-7 min-w-7 rounded px-2 text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 ${isTaken ? 'invisible' : ''}`} disabled={props.fenced || isTaken} aria-hidden={isTaken || undefined} onClick={() => { withdrawn.current = true; props.onWithdraw(); }}>{COPY.withdraw}</button>
  </div>;
}
