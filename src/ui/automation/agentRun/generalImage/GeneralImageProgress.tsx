import { usedAgyPlan } from '@/lib/automation/generalImage/agyPlan';
import { generalImageReceiptLines } from '@/lib/automation/generalImage/imageSpend';
import { GENERAL_IMAGE_RAIL_STEPS, generalImageLiveStage, generalImageRailStatus, generalImageStageTiming, generalImageStepTrack, type GeneralImageStepTrack } from './generalImageStageTiming';
import { generalImageTaskInspectionLimit } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import type { GeneralImageAttempt } from '@/lib/automation/generalImage/types';
import { Clock } from 'lucide-react';
import { GENERAL_IMAGE_LIVE_EVENT_MS, generalImageDraftLine, generalImageLiveLine, type GeneralImageLiveLine } from './generalImageLiveLine';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { EngineStateMark } from './EngineStateMark';
import { GeneralImagePhaseGlyph } from './GeneralImagePhaseGlyph';
import { askEnergyForPanelStage } from '@/ui/automation/agentRun/creative/partner/askEnergy';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as SHARED_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_PERFORMANCE_COPY as PERFORMANCE_COPY } from './generalImagePerformanceCopy';
import { GeneralImageAboutNumbers, GeneralImagePerformance } from './GeneralImagePerformance';
import { GeneralImagePaceControl } from './GeneralImagePaceControl';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY, generalImageAllowanceCopy, generalImageModelAllowanceCopy, generalImageSpendCopy, generalImageModelReceiptCopy, generalImageHoldPointCopy, generalImageTimeLeftCopy, generalImageUsedCountCopy } from './generalImageSetupCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { askWorkingElapsed } from '@/ui/automation/agentRun/creative/partner/askWorkingCopy';
import { AskStopControl } from '@/ui/automation/agentRun/creative/partner/AskStopControl';
import type { ProgressProps } from './generalImageWorkspaceTypes';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { MOTION_EASE, MOTION_MS, MOTION_SCALE } from '@/ui/primitives/motion';
import { ASK_RING_RADIUS, ASK_TICK_PATH } from '@/ui/primitives/askSpark';

const TERMINAL_PHASES: readonly GeneralImageTaskView['phase'][] = ['published', 'stopped', 'expired', 'failed'];

/** Whether the task's activity has ended: a terminal phase, or a recorded outcome still open to Keep or a correction. */
export function generalImageProgressFinished(view: GeneralImageTaskView): boolean {
  return TERMINAL_PHASES.includes(view.phase) || (['ready', 'partial', 'unsupported'].includes(view.phase)
    && view.tasks.some(task => task.taskId === view.taskId && task.outcome === view.phase));
}

/**
 * Whether the Progress block shows its own Stop: while work is under way, not while paused or settled. The action
 * bar shows its Stop only when this is false, so the panel never offers two Stops and never none mid-run.
 */
export function generalImageProgressStopShown(view: Pick<GeneralImageTaskView, 'phase' | 'activeRequest' | 'imageVariantsPending'>): boolean {
  if (TERMINAL_PHASES.includes(view.phase)) return false;
  const stage = generalImageLiveStage(view);
  return stage !== null && stage !== 'paused';
}

/**
 * The controller's reservations and settled charges share formatters with the usage details.
 * Image charges can exceed a reservation, so this line must not promise a hard upper bound.
 */
const agyPlanOnly = (view: GeneralImageTaskView) => view.imageCostMicros < 1_000 && usedAgyPlan(view);
export function GeneralImageSpendLine({ view, imageAllowanceMicros }: Readonly<{ view: GeneralImageTaskView; imageAllowanceMicros: number | null }>) {
  // Nothing of the limit is used by a picture made through the person's Antigravity.
  const limit = agyPlanOnly(view) ? null : imageAllowanceMicros;
  return <p data-general-image-spend="true" className="break-words text-[11px] leading-4 text-secondary">{[generalImageSpendCopy(view.modelCostMicros, view.modelAllowanceMicros, view.imageCostMicros, limit), ...generalImageReceiptLines(view.imageReceipts)].join(' ')}</p>;
}

/** A clock that ticks once a second while `ticking`, and stops (no timer at all) otherwise. */
function useTaskClock(now: () => number, ticking: boolean): number {
  const [current, setCurrent] = useState(() => now());
  useEffect(() => {
    if (!ticking) return;
    setCurrent(now());
    const interval = window.setInterval(() => setCurrent(now()), 1_000);
    return () => window.clearInterval(interval);
  }, [now, ticking]);
  return current;
}

const LIVE_LINE_HOLD_MS = 1_500;
/** Motion tokens this line uses: swap (one sentence replaces another) and the entrance rise in px. */
const LIVE_LINE_MO = { swap: MOTION_MS.swap, rise: 4 } as const;
const wallClock = () => Date.now();

/**
 * The running step's sentence (generalImageLiveLine), changing at most once every 1.5 s so a burst of entries reads as
 * progress rather than flicker. The render reads the wall clock; a one-second re-render is needed only while a request is
 * out (its quiet seconds may appear) or an event's sentence is waiting to hand the line back.
 */
function useLiveLine(view: GeneralImageTaskView): GeneralImageLiveLine | null {
  const live = generalImageLiveLine(view, Date.now());
  // With a deadline, GeneralImageProgress's own clock already re-renders the rail every second; a second timer here
  // would only double the wake-ups, so this one runs only for a run without a deadline.
  useTaskClock(wallClock, view.deadlineAt === null && (view.activeRequest !== null || live?.key.startsWith('event:') === true));
  // A fresh draft is owed its sentence even when the critic starts at once: it waits its turn, then holds like any line.
  const draft = generalImageDraftLine(view);
  const [owedDraft, setOwedDraft] = useState<GeneralImageLiveLine | null>(null);
  const handledDraft = useRef<string | null>(null);
  useEffect(() => {
    if (!draft || draft.line.key === handledDraft.current) return;
    handledDraft.current = draft.line.key;
    if (Date.now() - draft.at < GENERAL_IMAGE_LIVE_EVENT_MS) setOwedDraft(draft.line);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key names the entry and its text follows from it
  }, [draft?.line.key]);
  const next = owedDraft ?? live;
  const [shown, setShown] = useState(next);
  const shownAt = useRef(0);
  useEffect(() => { if (owedDraft && shown?.key === owedDraft.key) setOwedDraft(null); }, [owedDraft, shown?.key]);
  useEffect(() => {
    if (next?.key === shown?.key) return undefined;
    const wait = Math.max(0, shownAt.current + LIVE_LINE_HOLD_MS - Date.now());
    const timer = window.setTimeout(() => { shownAt.current = Date.now(); setShown(next); }, wait);
    return () => window.clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key names the entry and its text follows from it
  }, [next?.key, shown?.key]);
  // Seconds belong to the sentence on screen: a held older sentence never borrows the newer call's count.
  return shown && next?.key === shown.key ? { ...shown, quietSeconds: next.quietSeconds } : shown && { ...shown, quietSeconds: null };
}

/** The quiet seconds riding on a rail line, when the line carries them (the pending rail's line never does). */
function railLineQuietSeconds(line: Readonly<{ key: string; text: string }>): number | null {
  return 'quietSeconds' in line && typeof line.quietSeconds === 'number' ? line.quietSeconds : null;
}

/**
 * The sentence under the running step: it fades in and rises 4 px when its source changes, and the quiet seconds after
 * it count up without re-animating it. aria-hidden: the row's label already speaks the step, and seconds are never
 * announced. Still under reduced motion.
 */
function RailLiveLine({ line, still }: Readonly<{ line: Readonly<{ key: string; text: string }>; still: boolean }>) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = host.current;
    if (still || !element || typeof element.animate !== 'function') return;
    // The literal curve is var(--ease-out); the Web Animations API cannot read a CSS variable.
    const run = element.animate([{ transform: `translateY(${String(LIVE_LINE_MO.rise)}px)` }, { transform: 'none' }], { duration: LIVE_LINE_MO.swap, easing: MOTION_EASE.out });
    return () => { run.cancel(); };
  }, [line.key, still]);
  const quiet = railLineQuietSeconds(line);
  return <span ref={host} data-general-image-rail-latest="true" aria-hidden="true" title={line.text}
    className={`col-start-2 col-end-4 line-clamp-2 break-words text-[11px] font-normal leading-4 text-secondary ${still ? '' : 'animate-fade-in'}`} style={still ? undefined : { animationDuration: `${String(LIVE_LINE_MO.swap)}ms` }}>
    {/* The seconds never wrap apart: the line breaks before the dot, so "13" and "s" stay together on one line. */}
    {line.text}{quiet !== null ? <>{' '}<span data-general-image-rail-quiet="true" className="numeric whitespace-nowrap text-secondary">· {askWorkingElapsed(quiet)}</span></> : null}
  </span>;
}

/**
 * The step rail: Reading, Planning, Drafting and Checking in the canvas pill's own words. A finished step shows a tick
 * and the time it took on this page; the running step shows the working mark. There is no clock here: the canvas
 * pill carries the one running clock.
 */
function GeneralImageStepRail({ view, paused, body }: Readonly<{ view: GeneralImageTaskView; paused: boolean; body: boolean }>) {
  const track = generalImageStepTrack(view, Date.now());
  const journalLine = useLiveLine(view);
  // In Ask's opened row the row above already says the running sentence and keeps the one clock and the one moving mark;
  // saying the sentence, its seconds or a second loop here would say each twice.
  return <RailSteps track={track} paused={paused} journalLine={body ? null : journalLine} stillGlyph={body} />;
}

/**
 * The rail between Send and the request's first state: reading the photo is already under way. `line` is the setup
 * sentence (connecting, capturing, starting), shown under Reading so the panel speaks with one voice before the task exists.
 */
export function GeneralImagePendingSteps({ line }: Readonly<{ line?: string }> = {}) {
  return <section aria-label={COPY.progress} data-general-image-progress="pending" className="grid gap-1.5 py-1">
    <RailSteps track={{ taskId: '', current: 'reading', since: 0, totals: {}, seen: ['reading'], drafts: 0, checkedSinceDraft: false, untimed: null }} paused={false} journalLine={line ? { key: `pending:${line}`, text: line } : null} />
  </section>;
}

/**
 * A finished step: the shared ring and tick. When the step finishes while the rail is on screen the tick draws itself
 * (220 ms) and the mark swells once to 1.06; a rail that mounts finished, or a still page, shows it simply there.
 */
function RailDoneMark({ still, drawn }: Readonly<{ still: boolean; drawn: boolean }>) {
  const mark = useRef<SVGSVGElement>(null);
  const tick = useRef<SVGPathElement>(null);
  // Latched at this mark's own mount: the rail's `drawn` flips true one render after the rail mounts, and a step that
  // was already finished then must not replay its tick.
  const drawnAtMount = useRef(drawn);
  useEffect(() => {
    const path = tick.current;
    if (still || !drawnAtMount.current || !path || typeof path.animate !== 'function') return;
    const runs = [path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: MOTION_MS.tick, easing: MOTION_EASE.out, fill: 'backwards' }),
      mark.current?.animate([{ transform: 'scale(1)' }, { transform: `scale(${String(MOTION_SCALE.confirm)})` }, { transform: 'scale(1)' }], { duration: MOTION_MS.arrive, easing: MOTION_EASE.out })];
    return () => { for (const run of runs) run?.cancel(); };
  }, [still]);
  return <svg ref={mark} viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="text-success" data-general-image-rail-mark="done">
    <circle cx="8" cy="8" r={ASK_RING_RADIUS} />
    <path ref={tick} d={ASK_TICK_PATH} pathLength={1} strokeDasharray={1} strokeDashoffset={0} />
  </svg>;
}

function RailSteps({ track, paused, journalLine, stillGlyph = false }: Readonly<{ track: GeneralImageStepTrack | null; paused: boolean; journalLine: Readonly<{ key: string; text: string }> | null; stillGlyph?: boolean }>) {
  const still = usePrefersReducedMotion();
  // A step ticks itself in only when it finishes while the rail is on screen, not when the rail first mounts finished.
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; }, []);
  const lastIndex = GENERAL_IMAGE_RAIL_STEPS.length - 1;
  return <ol aria-label={COPY.rail} data-general-image-rail="true" className="grid gap-2.5">
    {GENERAL_IMAGE_RAIL_STEPS.map((step, index) => {
      const status = generalImageRailStatus(track, step);
      const word = RESULT_COPY.photoStep[step];
      const ms = track?.totals[step];
      const duration = status === 'done' && ms !== undefined && ms >= 500 ? COPY.stepDuration(ms) : null;
      const round = step === 'painting' && (track?.drafts ?? 0) > 1 ? COPY.repairRound(track!.drafts) : null;
      const spoken = status === 'done' ? COPY.stepDone(word, duration) : status === 'live' ? COPY.stepLive(word) : COPY.stepTodo(word);
      return <li key={step} data-general-image-rail-step={step} data-general-image-rail-status={status} aria-label={spoken}
        className={`relative grid grid-cols-[1rem_1fr_auto] items-center gap-x-2 text-[12px] leading-4 ${status === 'todo' ? 'text-muted' : status === 'live' ? 'font-medium text-primary' : 'text-secondary'}${still ? '' : ' transition-colors duration-[var(--mo-swap)]'}`}>
        {index < lastIndex ? <span aria-hidden="true" data-general-image-rail-spine="true" className="pointer-events-none absolute left-[7.5px] w-px overflow-hidden" style={{ top: status === 'done' ? 15 : 13, height: `calc(100% + 11px - ${status === 'done' ? 15 : 13}px)`, background: 'var(--text-secondary)' }}>
          <span data-general-image-rail-fill={status === 'done' ? 'full' : 'empty'} className="block h-full w-full bg-ask"
            style={{ transform: `scaleY(${status === 'done' ? 1 : 0})`, transformOrigin: 'top', transition: still ? 'none' : 'transform var(--mo-arrive) var(--ease-ai-settle)' }} />
        </span> : null}
        <span aria-hidden="true" className="relative flex h-4 w-4 items-center justify-center">
          {status === 'done' ? <RailDoneMark still={still} drawn={mounted.current} />
            : <span data-general-image-rail-mark={status === 'todo' ? 'todo' : undefined} className="relative flex items-center justify-center">
              <GeneralImagePhaseGlyph step={step} status={status} paused={paused} still={still || stillGlyph} />
              {/* Mounting a lit energy mark is what lights the top-bar Ask button, so one stays here unseen. */}
              {status === 'live' ? <span className="pointer-events-none absolute opacity-0"><EnergyMark view={askEnergyForPanelStage(paused ? 'paused' : 'working')} /></span> : null}
            </span>}
        </span>
        <span aria-hidden="true" className="flex min-w-0 items-center gap-1.5"><span className="min-w-0">{word}</span>{round ? <span data-general-image-rail-round="true" className="shrink-0 rounded-full bg-control-fill px-2 text-[11px] font-normal leading-4 tabular-nums text-primary">{round}</span> : null}</span>
        {duration ? <span aria-hidden="true" data-general-image-rail-duration="true" className={`numeric shrink-0 text-[11px] text-secondary ${still ? '' : 'animate-fade-in'}`}>{duration}</span> : <span />}
        {status === 'live' && journalLine && !paused ? <RailLiveLine key={journalLine.key} line={journalLine} still={still} /> : null}
      </li>;
    })}
  </ol>;
}

/**
 * The request as sent, shown at once in a waiting style with the marked area beside it; the plan's own sentence
 * replaces the quote when the planner sends it.
 */
export function GeneralImageRequestQuote({ goal, planned, area }: Readonly<{ goal: string; planned: string | null; area: ReactNode }>) {
  const text = planned ?? goal.trim();
  if (!text) return null;
  return <div data-general-image-request-quote={planned ? 'planned' : 'pending'} className="flex min-w-0 items-start gap-2">
    {area ? <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded border border-border bg-panel-raised">{area}</div> : null}
    <p className={`min-w-0 break-words text-[13px] leading-5 ${planned ? 'text-primary' : 'italic text-secondary'}`}>
      <span className="sr-only">{COPY.pendingRequest}: </span>{planned ? text : `“${text}”`}
    </p>
  </div>;
}

/** The paused state's still mark, on the family's ring: two bars, in the control grey the live line's paused dot uses. */
function PausedMark() {
  return <svg aria-hidden="true" focusable="false" data-general-image-paused-mark="true" viewBox="0 0 16 16" width={14} height={14} fill="none" stroke="currentColor"
    strokeWidth={1.5 * 16 / 14} strokeLinecap="round" strokeLinejoin="round" className="mt-px shrink-0 text-secondary"><circle cx="8" cy="8" r={ASK_RING_RADIUS} /><path d="M6.4 6v4M9.6 6v4" /></svg>;
}

/** Pause is a quiet text button: Stop is the one bordered control beside the rail. */
const PAUSE_CLASS = 'focus-ring -mx-1 inline-flex min-h-6 items-center rounded px-1 text-[11px] leading-4 text-secondary underline decoration-border underline-offset-2 mo-press transition-colors duration-150 ease-pro hover:text-primary hover:decoration-current disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:no-underline disabled:hover:text-[var(--button-disabled-text)] [@media(pointer:coarse)]:min-h-11';

/**
 * Current work and its deadline stay visible while cost and receipt details stay in the disclosure. While work runs it
 * is the step rail with Pause After This Draft under it.
 *
 * `variant="pinned"` (the default, for the task panel) pins it to the top of the panel's scrolling body with Stop
 * beside the rail. `variant="body"` is the opened body of Ask's live line (`AskEngineLiveLine`): it flows in place and
 * never draws a Stop (the row carries it) nor the final-minute warning. `variant="notices"` is that warning alone, which
 * the panel keeps in Ask's thread while the closed row stands in for the rail.
 */
export function GeneralImageProgress({ view, worker, now, onStop, onHold, onCancelHold, variant = 'pinned', inThread = false, composerHoldsWords = false }: Readonly<Pick<ProgressProps, 'view' | 'worker' | 'now'> & Partial<Pick<ProgressProps, 'allowanceMicros' | 'onPaceChange'>>> & { readonly onStop?: () => void; readonly onHold?: () => void; readonly onCancelHold?: () => void; readonly variant?: 'pinned' | 'body' | 'notices'; readonly inThread?: boolean; readonly composerHoldsWords?: boolean }) {
  // Pause and Cancel Pause are one button: the second click of a double click must not take the first back.
  const pauseHeld = useHeldAfterSwap(view.holdRequested ? 'cancel-pause' : 'pause');
  const terminal = TERMINAL_PHASES.includes(view.phase);
  const recordedOutcome = !terminal && generalImageProgressFinished(view);
  const stage = generalImageLiveStage(view);
  // Only the final-minute warning needs a ticking clock here; the running time is the canvas pill's.
  const current = useTaskClock(now, !terminal && view.deadlineAt !== null);
  const remaining = view.deadlineAt === null ? null : Math.max(0, view.deadlineAt - current);
  const deadlineWarning = remaining !== null && remaining < 120_000 && !terminal;
  if (terminal || (recordedOutcome && !deadlineWarning) || (!stage && !deadlineWarning)) return null;
  const holdPoint = generalImageHoldPointCopy(view.holdPoint, worker);
  const running = stage !== 'paused';
  const timeLeftLabel = recordedOutcome ? COPY.reviewTimeLeft : COPY.timeLeft;
  const body = variant === 'body';
  const notices = variant === 'notices';
  if (notices && !deadlineWarning) return null;
  // In Ask's thread the turn's Stop is the send button's seat; only while Ask's box holds words (and that seat is Send)
  // does the rail draw it, small, so the column always has exactly one.
  const stopShown = !body && !!onStop && running && generalImageProgressStopShown(view) && (!inThread || composerHoldsWords);
  return <section aria-label={COPY.progress} data-general-image-progress="true" data-general-image-progress-variant={variant}
    // In Ask's thread the panel body is the reply column (4px sides) and scrolls with earlier turns, so the pinned block
    // neither sticks, bleeds past the column, draws a rule nor paints a background there; its left edge is the reply text's.
    className={body || notices ? 'grid gap-1.5' : inThread ? 'grid gap-1.5 py-2' : `sticky top-0 z-10 -mx-3 grid gap-1.5 border-b border-border px-3 py-2 ${view.phase === 'held' ? 'bg-panel-raised' : 'bg-panel'}`}>
    {stage && !notices ? <div className="grid gap-1">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {stage === 'saving' ? <p data-general-image-now className="flex items-center gap-1.5 text-[12px] leading-4 text-primary"><EnergyMark view={askEnergyForPanelStage(stage)} /><span>{COPY.stage.saving}</span></p>
            : <GeneralImageStepRail view={view} paused={stage === 'paused'} body={body} />}
        </div>
        {stopShown ? <div data-general-image-run-controls="true" className="shrink-0">
          <AskStopControl label={RESULT_COPY.stop} stoppingLabel={ASK_COPY.stopping} onStop={onStop} compact={inThread} />
        </div> : null}
      </div>
      {/* Pause sits under the rail, on the step words' own left edge, so only Stop narrows the running sentence. */}
      {running && (view.holdRequested || (onHold && stage !== 'saving')) ? <p data-general-image-pause-row="true" className="flex flex-wrap items-center gap-x-2 pl-6 text-[11px] leading-4 text-secondary">
        {view.holdRequested ? <span>{COPY.pausing}</span> : null}
        {onHold && stage !== 'saving' ? <button type="button" className={PAUSE_CLASS} disabled={view.transitionPending}
          {...busyRefusal(view.holdRequested ? pauseHeld : false, () => { if (view.holdRequested) onCancelHold?.(); else onHold(); })}>{view.holdRequested ? COPY.cancelPause : COPY.pauseAfterDraft}</button> : null}
      </p> : null}
    </div> : null}
    {/* What is paused and what still runs are read together: one mark, then the words. */}
    {view.phase === 'held' && !notices ? <div data-general-image-held="true" className="flex items-start gap-1.5">
      <PausedMark />
      <div className="grid min-w-0 gap-0.5">
        {holdPoint ? null : <p data-general-image-now className="text-[12px] leading-4 text-primary">{COPY.stage.paused}</p>}
        <p className={holdPoint ? 'text-[12px] leading-4 text-primary' : 'text-[11px] leading-4 text-secondary'}>{holdPoint ? `${holdPoint} ` : ''}{COPY.taskTimeContinues}</p>
      </div>
    </div> : null}
    {/* Only this line takes the warning tint; the rail above it keeps the panel's own surface. */}
    {deadlineWarning && !body ? <p data-general-image-deadline-warning="true" className="flex flex-wrap items-center gap-1.5 rounded border border-warn-border bg-warn-surface px-2 py-1 text-[11px] leading-4 text-primary">
      <EngineStateMark kind="timed-out" size={14} className="text-warn" />
      {SHARED_COPY.finalMinuteWarning}
      <output aria-label={timeLeftLabel} aria-live="off" className="tabular-nums">{generalImageTimeLeftCopy(view.deadlineAt, current)}</output>
    </p> : null}
  </section>;
}

/**
 * Usage, pace and the recorded attempts, for the panel's Details. A recorded outcome also states here how long a
 * result can still be kept. The clock runs only while something on it is shown.
 */
export function GeneralImageProgressUsage({ view, allowanceMicros, onPaceChange, now }: Readonly<Omit<ProgressProps, 'worker'>>) {
  const id = useId();
  const terminal = TERMINAL_PHASES.includes(view.phase);
  const recordedOutcome = !terminal && generalImageProgressFinished(view);
  const [open, setOpen] = useState(false);
  const current = useTaskClock(now, !terminal && (open || recordedOutcome));
  const timing = generalImageStageTiming(view);
  const allowance = generalImageAllowanceCopy(view.imageCostMicros, agyPlanOnly(view) ? null : allowanceMicros);
  const hasSpend = view.modelCostMicros > 0 || view.imageCostMicros > 0 || !!view.imageReceipts?.length;
  const usage = [[view.modelCalls, GENERAL_IMAGE_LIMITS.maxModelCalls, COPY.modelCall], [view.experiments, GENERAL_IMAGE_LIMITS.maxExperiments, COPY.experiment], [view.inspections, generalImageTaskInspectionLimit(view), COPY.inspection], [view.candidates.length, GENERAL_IMAGE_LIMITS.maxCandidates, COPY.draft]] as const;
  return <>
    {!terminal && !recordedOutcome && hasSpend ? <GeneralImageSpendLine view={view} imageAllowanceMicros={allowanceMicros} /> : null}
    {timing ? <p data-general-image-stage-timing className="text-[11px] leading-4 text-secondary" title={RESULT_COPY.stageTimingMeaning}>{RESULT_COPY.stageTiming(timing)}</p> : null}
    {recordedOutcome ? <div className="grid gap-1 text-[11px] leading-4 text-secondary"><p className="flex items-center gap-1.5"><Clock size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />{COPY.reviewTimeLeft} <output aria-label={COPY.reviewTimeLeft} aria-live="off" className="tabular-nums text-[12px] font-medium text-primary">{generalImageTimeLeftCopy(view.deadlineAt, current)}</output></p><p>{COPY.recordedOutcomeTime}</p></div> : null}
    <details className="border-t border-border" onToggle={event => setOpen(event.currentTarget.open)}><summary className="focus-ring min-h-11 cursor-pointer rounded px-2 py-2 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.details}</summary><div className="grid gap-2 border-t border-border py-2">{!terminal && !recordedOutcome ? <p className="text-[11px] text-secondary">{COPY.timeLeft} <output aria-label={COPY.timeLeft} aria-live="off" className="tabular-nums">{generalImageTimeLeftCopy(view.deadlineAt, current)}</output></p> : null}<GeneralImagePerformance view={view} now={current} /><GeneralImagePaceControl id={`${id}-pace`} pace={view.pace} onPaceChange={onPaceChange} /><p className="break-words text-[11px] leading-4 tabular-nums text-secondary">{usage.map(([value, maximum, noun]) => generalImageUsedCountCopy(value, maximum, noun)).join(' · ')} · {COPY.request(view.step, GENERAL_IMAGE_LIMITS.maxAssignmentTasks)}</p><GeneralImageAboutNumbers><p className="break-words">{PERFORMANCE_COPY.workCountsMeaning}</p></GeneralImageAboutNumbers><p className="break-words text-[11px] leading-4 tabular-nums text-secondary">{COPY.modelUsage}: {generalImageModelAllowanceCopy(view.modelCostMicros, view.modelAllowanceMicros)}</p>{allowance ? <p className="break-words text-[11px] leading-4 tabular-nums text-secondary">{COPY.imageUsage}: {allowance}</p> : null}{view.modelReceipts.length ? <details className="border-t border-border text-[11px] leading-4 text-secondary"><summary className="focus-ring min-h-11 cursor-pointer rounded px-2 py-2 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.modelReceipts}</summary><p>{COPY.modelReceiptMeaning}</p><ol className="grid gap-1 py-2 tabular-nums">{view.modelReceipts.map((receipt, index) => <li className="break-words border-l-2 border-border pl-2" key={`${receipt.taskId}-${receipt.intentEpoch}-${index}`}>{generalImageModelReceiptCopy(receipt)}</li>)}</ol></details> : null}{view.attempts.length ? <section className="grid gap-1 text-[11px] leading-4 text-secondary"><p className="tabular-nums text-primary">{COPY.attempts(view.attempts.length)}</p><p>{COPY.attemptMeaning(view.attempts.length, view.noProgressStreak)}</p><ol className="grid gap-2">{view.attempts.map(attempt => <AttemptEntry key={attempt.sequence} attempt={attempt} />)}</ol></section> : null}</div></details>
  </>;
}

function AttemptEntry({ attempt }: Readonly<{ attempt: GeneralImageAttempt }>) {
  return <li className="grid gap-0.5 border-l-2 border-border pl-2">
    <span className="text-primary">{COPY.attemptEntry(attempt.sequence, attempt.kind, attempt.outcome)}</span>
    <span>{COPY.attemptRequirements(attempt.requirementIds)} · {COPY.attemptReview(attempt.verdict)}</span>
    {attempt.candidateId ? <span>{COPY.attemptDraft(/\d+$/.exec(attempt.candidateId)?.[0])}</span> : null}
    {attempt.note ? <span>{COPY.attemptNote(attempt.note)}</span> : null}
  </li>;
}
