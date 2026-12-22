import { ChevronRight } from 'lucide-react';
import { Fragment, lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import type { GeneralImageTaskView, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { engineEstimateRoute, generalImageUsualMs } from '@/ui/automation/agentRun/generalImage/generalImageEstimate';
import { generalImageLiveStage, generalImageRailStep } from '@/ui/automation/agentRun/generalImage/generalImageStageTiming';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { leaveGhost, MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';

import { askEnergyForPanelStage } from './askEnergy';
import { AskStopControl } from './AskStopControl';
import { ASK_LIVE_LINE_COPY as COPY, ASK_LIVE_PHASES, askLiveLine, type AskLivePhase } from './askLiveLineCopy';

/**
 * The opened body is the image task's own rail, which lives in agent-image-task; a running task has already loaded
 * that chunk, so this resolves at once, and Ask's chunk never statically imports the image task.
 */
const GeneralImageProgress = lazy(() => import('@/ui/automation/agentRun/generalImage/GeneralImageProgress').then(module => ({ default: module.GeneralImageProgress })));

const wallClock = () => Date.now();

/** Re-renders once a second while `ticking`; with no timer at all otherwise. */
function useLiveClock(now: () => number, ticking: boolean): number {
  const [current, setCurrent] = useState(() => now());
  useEffect(() => {
    if (!ticking) return undefined;
    setCurrent(now());
    const timer = window.setInterval(() => setCurrent(now()), 1000);
    return () => window.clearInterval(timer);
  }, [now, ticking]);
  return current;
}

type DotStatus = 'done' | 'live' | 'todo';

/**
 * One of the four step dots. The running step is a 14 px pill that widens into place (a paused one is the same pill,
 * hollow), so it never reads as one more finished dot; nothing loops.
 */
function StepDot({ status, paused }: Readonly<{ status: DotStatus; paused: boolean }>) {
  const look = status === 'live' ? (paused ? 'w-3.5 border border-[var(--text-secondary)] bg-transparent' : 'w-3.5 bg-ask') : status === 'done' ? 'w-1.5 bg-[var(--text-secondary)]' : 'w-1.5 border border-control bg-transparent';
  return <span data-ask-live-dot={status} className={`block h-1.5 rounded-full transition-[width,background-color] duration-[var(--mo-enter)] ease-pro motion-reduce:transition-none ${look}`} />;
}

/**
 * The line between two step dots. It fills once, left to right, when the step after it starts, so the four dots read as
 * one track; the fill follows the request's own step and never a clock.
 */
function StepLink({ reached }: Readonly<{ reached: boolean }>) {
  return <span data-ask-live-link={reached ? 'reached' : 'ahead'} className="block h-px w-2.5 bg-[var(--border-control)]">
    <span className={`block h-full origin-left bg-[var(--text-secondary)] transition-transform duration-[var(--mo-arrive)] ease-pro motion-reduce:transition-none ${reached ? 'scale-x-100' : 'scale-x-0'}`} />
  </span>;
}

export interface AskEngineLiveLineProps {
  /** The step the engine is in. `done` is the moment after Checking, while the result is being saved. */
  readonly phase: AskLivePhase | 'done';
  /** What it is doing in the person's terms ("Drafting the new background"); the step's own words when absent. */
  readonly doing?: string | null;
  /** When the turn started, on the same clock as `now`; null hides the time. */
  readonly startedAt: number | null;
  /** How long this kind of request usually takes (`generalImageUsualMs`); null shows the elapsed time alone. */
  readonly usualMs: number | null;
  readonly now?: () => number;
  /** A paused turn: the mark goes still and grey, the words say Paused, and no time is promised. */
  readonly paused?: boolean;
  /** An on-device preview is standing in on the photo until the engine's result arrives. */
  readonly standIn?: boolean;
  readonly defaultOpen?: boolean;
  /** The opened body: the step rail, the parts list and Pause. Not mounted until the row is opened. */
  readonly children?: ReactNode;
  /** A Stop at the row's right end, for a seat whose rail Stop this row replaces; none when absent. */
  readonly stop?: ReactNode;
}

/**
 * The one row an engine turn shows while it works: Ask's mark, what it is doing, and a clock that knows the usual
 * time. Four dots under it stand for Reading, Planning, Drafting and Checking, and open the full rail in place.
 *
 * Stop is the composer's send button (`AskSendButton`'s `onStop`); `stop` adds one only where the row stands in for
 * a rail that drew its own (the engine panel in Ask's thread), so standing in never removes a Stop.
 * The clock is hidden from screen readers so they are not told each second; the words are not a live region, so
 * the panel's own status line stays the one voice that announces.
 */
export function AskEngineLiveLine({ phase, doing = null, startedAt, usualMs, now = wallClock, paused = false, standIn = false, defaultOpen = false, children, stop = null }: AskEngineLiveLineProps) {
  const bodyId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const current = useLiveClock(now, startedAt !== null && !paused);
  const step: AskLivePhase = phase === 'done' ? 'checking' : phase;
  const line = askLiveLine({ phase: step, doing: paused ? COPY.paused : phase === 'done' ? doing ?? COPY.finishing : doing,
    elapsedMs: startedAt === null ? 0 : Math.max(0, current - startedAt), usualMs: paused || phase === 'done' ? null : usualMs });
  const stepIndex = ASK_LIVE_PHASES.indexOf(step);
  const dotStatus = (index: number): DotStatus => phase === 'done' || index < stepIndex ? 'done' : index === stepIndex ? 'live' : 'todo';
  const toggle = () => setOpen(value => !value);

  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = body.current;
    if (!open || !element || motionStill() || typeof element.animate !== 'function') return undefined;
    const run = element.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: MOTION_MS.enter, easing: MOTION_EASE.out });
    return () => { run.cancel(); };
  }, [open]);

  // When work ends the row goes at once; an inert copy drops 4 px and fades where it stood (none under reduced motion).
  // Layout cleanup runs before React removes the row, so it is still laid out here.
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = row.current;
    return () => {
      if (!element?.isConnected) return;
      // Motion must never break the removal: a failure only means no fade.
      try { leaveGhost(element); } catch { /* no fade */ }
    };
  }, []);

  const canOpen = children !== undefined && children !== null && children !== false;
  const dots = <span aria-hidden="true" className="flex items-center gap-0.5">
    {ASK_LIVE_PHASES.map((name, index) => <Fragment key={name}>
      {index > 0 ? <StepLink reached={dotStatus(index) !== 'todo'} /> : null}
      <StepDot status={dotStatus(index)} paused={paused} />
    </Fragment>)}
  </span>;
  const stepWords = COPY.stepOf(COPY.step[step], stepIndex + 1, ASK_LIVE_PHASES.length);
  return <div ref={row} data-ask-engine-live-line={line.stage} data-ask-thread-row="working" data-ask-live-open={open ? 'true' : 'false'} className="grid min-w-0 gap-1 px-1 animate-slide-up-fade motion-reduce:animate-none">
    {/* A pointer may open the row from the words too; the dots are the one keyboard and screen-reader control. */}
    <p data-ask-live-words="true" title={line.text} onClick={canOpen ? toggle : undefined}
      className={`flex min-w-0 items-center gap-1.5 text-[13px] leading-5 text-primary ${canOpen ? 'cursor-pointer' : ''}`}>
      <span data-ask-working-mark="true" className="inline-flex shrink-0"><EnergyMark view={askEnergyForPanelStage(paused ? 'paused' : 'working')} /></span>
      <span key={line.words} data-ask-live-sentence="true" className="min-w-0 truncate animate-fade-in motion-reduce:animate-none">{line.words}</span>
      {startedAt === null ? null : <span data-ask-live-time="true" aria-hidden="true" className="numeric shrink-0 whitespace-nowrap tabular-nums text-secondary">·&nbsp;{line.time}</span>}
      {/* The words' click opens the row; a press on Stop must only stop. */}
      {stop ? <span data-ask-live-stop="true" className="ml-auto shrink-0" onClick={event => event.stopPropagation()}>{stop}</span> : null}
    </p>
    {/* pl-5 puts the first dot under the first letter: the 14px mark plus the row's 6px gap. */}
    <div className="flex min-w-0 items-center pl-5">
      {canOpen ? <button type="button" data-ask-live-dots="true" aria-expanded={open} aria-controls={bodyId} aria-label={`${stepWords}. ${open ? COPY.hideSteps : COPY.showSteps}`} title={open ? COPY.hideSteps : COPY.showSteps} onClick={toggle}
        className="btn btn-ghost focus-ring ask-focus-ring -mx-1.5 -my-1 inline-flex min-h-5 items-center gap-1.5 rounded px-1.5 py-1 font-medium mo-press hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{dots}
          {/* The visible word and chevron say the dots open the steps; the button's name stays its aria-label. */}
          <span aria-hidden="true" className="inline-flex items-center gap-0.5 text-[11px] font-normal leading-4 text-secondary">{COPY.steps}
            <ChevronRight size={12} strokeWidth={1.5} absoluteStrokeWidth className={`shrink-0 transition-transform duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} /></span></button>
        : <span role="img" data-ask-live-dots="true" aria-label={stepWords} className="inline-flex min-h-3 items-center">{dots}</span>}
    </div>
    {/* The small lines share one size and one left edge (the words'), in this order: stand-in, keep working, then the
        route line the thread draws under the row. */}
    {standIn ? <p data-ask-live-stand-in="true" className="pl-5 text-[11px] leading-4 text-secondary">{COPY.standIn}</p> : null}
    {line.keepWorking ? <p data-ask-live-keep-working="true" className="pl-5 text-[11px] leading-4 text-secondary animate-fade-in motion-reduce:animate-none">{line.keepWorking}</p> : null}
    {open && canOpen ? <div ref={body} id={bodyId} role="group" aria-label={COPY.steps} data-ask-live-body="true" className="mt-1 grid min-w-0 gap-2 pl-5">{children}</div> : null}
  </div>;
}

export interface AskEngineTaskLiveLineProps {
  readonly view: GeneralImageTaskView;
  readonly worker: GeneralImageWorkerStatus | null;
  /** Whether this request may use the paid image service; it picks which usual time applies before this device has its own. */
  readonly imageServiceAllowed?: boolean;
  readonly doing?: string | null;
  readonly standIn?: boolean;
  readonly now?: () => number;
  readonly onHold?: () => void;
  readonly onCancelHold?: () => void;
  /** The run's Stop, drawn at the row's end while the run is not paused; pass it only where the rail's Stop would show. */
  readonly onStop?: () => void;
  /** The parts list, shown under the rail in the opened body. */
  readonly parts?: ReactNode;
  readonly defaultOpen?: boolean;
}

/**
 * The live line for a running engine task, read from the same view the rail reads: its step, when it started and
 * how long this kind of request usually takes. The opened body is today's rail (without its Stop: `onStop` puts it
 * on the row) with Pause under it, then the parts list. Draws nothing once the task is no longer working.
 */
export function AskEngineTaskLiveLine({ view, worker, imageServiceAllowed = false, doing = null, standIn = false, now = wallClock, onHold, onCancelHold, onStop, parts = null, defaultOpen = false }: AskEngineTaskLiveLineProps) {
  const stage = generalImageLiveStage(view);
  if (stage === null) return null;
  const step = generalImageRailStep(view);
  const phase: AskLivePhase | 'done' = stage === 'saving' ? 'done' : step ?? 'reading';
  return <AskEngineLiveLine phase={phase} doing={doing} startedAt={view.startedAt} usualMs={generalImageUsualMs(worker, engineEstimateRoute(view.goal, imageServiceAllowed))}
    now={now} paused={stage === 'paused'} standIn={standIn} defaultOpen={defaultOpen}
    stop={onStop && stage !== 'paused' ? <AskStopControl compact label={COPY.stop} stoppingLabel={COPY.stopping} onStop={onStop} /> : null}>
    <Suspense fallback={null}>
      <GeneralImageProgress variant="body" view={view} worker={worker} now={now} onHold={onHold} onCancelHold={onCancelHold} />
    </Suspense>
    {parts}
  </AskEngineLiveLine>;
}
