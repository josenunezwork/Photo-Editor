import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { MOTION_EASE, MOTION_MS, playLoop } from '@/ui/primitives/motion';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_ENGINE_STEP_WORDS } from './projectMethodsCopy';


export type ProjectEngineActivity = 'preparing' | 'writing' | 'trial';
export type ProjectEngineStepState = 'waiting' | 'active' | 'done' | 'failed';
export type ProjectEngineSegmentState = 'empty' | 'filled' | 'dashed';

const ORDER: readonly ProjectEngineActivity[] = ['preparing', 'writing', 'trial'];
/** The words under the three nodes. The live sentence stays the card's `role="status"` line. */
export const PROJECT_ENGINE_STEPS_COPY: Readonly<Record<ProjectEngineActivity, string>> = PROJECT_ENGINE_STEP_WORDS;
/** Engine calls drawn as pips; past this the last pip pulses instead of the row growing. */
export const PROJECT_ENGINE_PIP_CAP = 6;

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const subscribeStill = (listener: () => void) => {
  const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION) : null;
  query?.addEventListener?.('change', listener);
  return () => { query?.removeEventListener?.('change', listener); };
};
const prefersStillNow = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;

export interface ProjectEngineStepsInput {
  readonly activity: ProjectEngineActivity | null;
  readonly failed: boolean;
  readonly done: boolean;
  /** The sample previews are already read, so an idle track shows the first step done. */
  readonly ready?: boolean;
  /** The step that last ran; a failure with no live step is drawn on it. */
  readonly last?: ProjectEngineActivity | null;
}

/**
 * Which node is waiting, live, done or failed. A failure has no step of its own in the card's state, so it lands
 * on the step that last ran; with previews still on screen nothing was sent yet, so it lands on writing.
 */
export function projectEngineStepStates({ activity, failed, done, ready = false, last = null }: ProjectEngineStepsInput): readonly ProjectEngineStepState[] {
  if (activity) {
    const at = ORDER.indexOf(activity);
    return ORDER.map((_, index) => index < at ? 'done' : index === at ? 'active' : 'waiting');
  }
  if (done) return ORDER.map(() => 'done');
  if (failed) {
    const at = ready || !last ? 1 : ORDER.indexOf(last);
    return ORDER.map((_, index) => index < at ? 'done' : index === at ? 'failed' : 'waiting');
  }
  return ORDER.map((_, index) => index === 0 && ready ? 'done' : 'waiting');
}

/** The line out of a done step is filled; the line into a failed step is dashed. */
export function projectEngineSegmentStates(states: readonly ProjectEngineStepState[]): readonly ProjectEngineSegmentState[] {
  return [0, 1].map(index => states[index + 1] === 'failed' ? 'dashed' : states[index] === 'done' ? 'filled' : 'empty');
}

/** 1.25 screen px on the 12 px glyph, in the 16-unit grid. */
const STROKE_12 = (1.25 * 16) / 12;
const NODE_HUE: Readonly<Record<Exclude<ProjectEngineStepState, 'active'>, string>> = { waiting: 'text-muted', done: 'text-success', failed: 'text-warn' };

/** One 12 px node on the family grid: the shared ring, plus the shared tick (done) or needs-a-look stem and dot (failed). */
function StepGlyph({ state, still, settled }: Readonly<{ state: Exclude<ProjectEngineStepState, 'active'>; still: boolean; settled: RefObject<boolean> }>) {
  const tick = useRef<SVGPathElement>(null);
  // The tick draws itself once, when this node turns done in front of the person. `settled` is still false in the
  // track's first commit (a child's effect runs before its parent's), so a mark that was already true appears whole.
  useEffect(() => {
    if (state !== 'done' || still || !settled.current) return;
    tick.current?.animate?.([{ strokeDasharray: 1, strokeDashoffset: 1 }, { strokeDasharray: 1, strokeDashoffset: 0 }], { duration: MOTION_MS.tick, easing: MOTION_EASE.out });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only by design: a later reduced-motion or state change must not replay the draw.
  }, []);
  return <svg aria-hidden="true" className={NODE_HUE[state]} data-project-engine-step-glyph={state} fill="none" focusable="false" height="12"
    stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={STROKE_12} viewBox="0 0 16 16" width="12">
    <circle cx="8" cy="8" r="5.75" {...(state === 'done' ? { fill: 'currentColor', fillOpacity: 0.22 } : {})} />
    {state === 'done' ? <path d="M5.2 8.3l2 2 3.6-4" data-project-engine-tick="true" pathLength={1} ref={tick} /> : null}
    {state === 'failed' ? <>
      <path d="M8 4.9V8.4" />
      <circle cx="8" cy="10.9" fill="currentColor" r="0.9" stroke="none" />
    </> : null}
  </svg>;
}

function StepNode({ name, state, still, settled }: Readonly<{ name: ProjectEngineActivity; state: ProjectEngineStepState; still: boolean; settled: RefObject<boolean> }>) {
  return <span aria-hidden="true" className="grid size-4 place-items-center" data-project-engine-step={state} data-project-engine-step-name={name}>
    {state === 'active' ? <EnergyMark ask={false} view={energyView('working')} /> : <StepGlyph key={state} settled={settled} state={state} still={still} />}
  </span>;
}

/**
 * One engine call: a 5 px dot in its own row just under the line, where it is not lost against the line. It fades in
 * once; the pip standing for every call past the cap pulses while writing is live.
 */
function CallPip({ index, pulse, still }: Readonly<{ index: number; pulse: boolean; still: boolean }>) {
  const dot = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (still) return;
    dot.current?.animate?.([{ opacity: 0, transform: 'scale(0.4)' }, { opacity: 1, transform: 'scale(1)' }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only by design: the pip arrives once.
  }, []);
  useEffect(() => {
    if (!pulse || still) return;
    // A breath on half the loop tempo, eased out both ways like the grammar's SMIL breaths; paused in a hidden tab.
    const node = dot.current;
    const loop = node ? playLoop(node, [{ opacity: 0.5, easing: MOTION_EASE.out }, { opacity: 1, easing: MOTION_EASE.out }, { opacity: 0.5 }], { duration: MOTION_MS.tempo / 2 }) : null;
    return () => { loop?.cancel(); };
  }, [pulse, still]);
  return <span className="absolute top-[calc(50%+3px)] -ml-[2.5px] size-[5px] rounded-full bg-[var(--ask)]" data-project-engine-pip={pulse ? 'more' : 'call'}
    data-project-engine-pip-motion={pulse && !still ? 'pulsing' : 'still'} ref={dot}
    style={{ left: `${String(((index + 1) / (PROJECT_ENGINE_PIP_CAP + 1)) * 100)}%` }} />;
}

function Segment({ state, still, pips = 0, over = false }: Readonly<{ state: ProjectEngineSegmentState; still: boolean; pips?: number; over?: boolean }>) {
  return <span aria-hidden="true" className="relative block h-full min-w-0 flex-1" data-project-engine-segment={state}>
    <svg aria-hidden="true" className="absolute inset-x-0 top-[calc(50%-0.5px)] block w-full" data-project-engine-line="true" focusable="false" height="1">
      <line stroke={state === 'dashed' ? 'var(--warn)' : 'var(--border-control)'} strokeDasharray={state === 'dashed' ? '2 3' : undefined}
        strokeLinecap="round" strokeWidth="1" x1="0" x2="100%" y1="0.5" y2="0.5" />
    </svg>
    <span className="absolute inset-x-0 top-[calc(50%-0.5px)] block h-px origin-left bg-[var(--ask)]" data-project-engine-fill={state === 'filled' ? 'full' : 'none'}
      style={{ transform: `scaleX(${state === 'filled' ? '1' : '0'})`, transition: still ? 'none' : `transform ${String(MOTION_MS.arrive)}ms var(--ease-ai-settle)` }} />
    {Array.from({ length: pips }, (_, index) => <CallPip index={index} key={index} pulse={over && index === pips - 1} still={still} />)}
  </span>;
}

const STOP_BUTTON = 'btn btn-quiet focus-ring group inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium leading-4 text-primary mo-press transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11';

/**
 * Stop for the card's header row, while writing can be stopped. It wears Ask's Stop drawing (the shared ring with the
 * small square) rather than a bare square, and it stays off the step track, where it shortened the line it stood on.
 */
export function ProjectMethodEngineStop({ onStop }: Readonly<{ onStop: () => void }>) {
  return <button className={STOP_BUTTON} data-project-engine-stop="true" onClick={onStop} type="button">
    <svg aria-hidden="true" className="shrink-0" data-project-engine-stop-glyph="true" fill="none" focusable="false" height="12" stroke="currentColor"
      strokeLinecap="round" strokeLinejoin="round" strokeWidth={STROKE_12} viewBox="0 0 16 16" width="12">
      <circle cx="8" cy="8" r="5.75" />
      <rect fill="currentColor" height="4.5" rx="1.25" stroke="none" width="4.5" x="5.75" y="5.75" />
    </svg>
    {COPY.engineStop}
  </button>;
}
const LABEL_HUE: Readonly<Record<ProjectEngineStepState, string>> = { waiting: 'text-muted', active: 'text-primary', done: 'text-secondary', failed: 'text-warn' };
const LABEL_ALIGN = ['text-left', 'text-center', 'text-right'] as const;

export interface ProjectMethodEngineStepsProps {
  readonly activity: ProjectEngineActivity | null;
  /** Engine calls sent so far while writing. */
  readonly call: number;
  readonly failed: boolean;
  readonly done: boolean;
  /** The sample previews are already read. */
  readonly ready?: boolean;
}

/**
 * How far the engine is in writing a Look: three nodes that light in turn (read the samples, write, try on the
 * samples), a line that fills as each finishes, and one pip per engine call while it writes. Stop is the card
 * header's (`ProjectMethodEngineStop`). The nodes are drawings; the labels under them and the card's status
 * line carry the meaning. Under reduced motion every fill and tick is simply there.
 */
export function ProjectMethodEngineSteps({ activity, call, failed, done, ready = false }: ProjectMethodEngineStepsProps) {
  const still = useSyncExternalStore(subscribeStill, prefersStillNow, () => false);
  const [last, setLast] = useState<ProjectEngineActivity | null>(activity);
  if (activity && activity !== last) setLast(activity);
  const settled = useRef(false);
  useEffect(() => { settled.current = true; }, []);
  const states = projectEngineStepStates({ activity, failed, done, ready, last });
  const [first, second] = projectEngineSegmentStates(states);
  const writing = activity === 'writing';
  const calls = Math.max(0, Math.floor(call));
  return <div className="grid gap-1" data-project-engine-steps={activity ?? (done ? 'done' : failed ? 'failed' : 'idle')}>
    <div className="grid h-7 items-center gap-x-1" style={{ gridTemplateColumns: '16px minmax(0, 1fr) 16px minmax(0, 1fr) 16px' }}>
      <StepNode name="preparing" settled={settled} still={still} state={states[0] ?? 'waiting'} />
      <span className="flex h-full min-w-0"><Segment state={first ?? 'empty'} still={still} /></span>
      <StepNode name="writing" settled={settled} still={still} state={states[1] ?? 'waiting'} />
      <span className="flex h-full min-w-0"><Segment over={calls > PROJECT_ENGINE_PIP_CAP} pips={writing ? Math.min(calls, PROJECT_ENGINE_PIP_CAP) : 0} state={second ?? 'empty'} still={still} /></span>
      <StepNode name="trial" settled={settled} still={still} state={states[2] ?? 'waiting'} />
    </div>
    <ol className="grid grid-cols-3 gap-2 text-[11px] leading-4">
      {ORDER.map((name, index) => <li aria-current={states[index] === 'active' ? 'step' : undefined} className={`min-w-0 truncate ${LABEL_ALIGN[index] ?? ''} ${LABEL_HUE[states[index] ?? 'waiting']}`}
        data-project-engine-step-label={name} key={name}>{PROJECT_ENGINE_STEPS_COPY[name]}</li>)}
    </ol>
  </div>;
}

/**
 * The sample row while its previews are being read: the same frames the pictures will fill, each with the house
 * sheen, and each name already under its frame, so nothing jumps when the pictures arrive.
 */
export function ProjectMethodSampleSkeletons({ titles }: Readonly<{ titles: readonly string[] }>) {
  return <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5" data-project-engine-sample-skeletons="true">
    {titles.map((title, index) => <li className="grid min-w-0 gap-1 text-[11px] text-primary" key={`${String(index)}-${title}`}>
      <span className="relative block aspect-square w-full overflow-hidden rounded bg-control-fill"><SkeletonSheen index={index} /></span>
      <span className="truncate" title={title}>{title}</span>
    </li>)}
  </ul>;
}
