import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { GeneralImageEngineProblemKind } from '@/lib/automation/generalImage/engineProblem';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { prefersReducedMotionNow } from '@/ui/hooks/usePrefersReducedMotion';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { ASK_REFUSED_BAR_PATH, ASK_RING_RADIUS } from '@/ui/primitives/askSpark';

/** "Absent or not ready", the dash the engine signal already uses. */
const ABSENT_DASH = '1.6 2.2';

export const ENGINE_STATE_MARK_KINDS = Object.freeze([
  'signed-out', 'tool-missing', 'usage-limit', 'key', 'sandbox', 'offline', 'refused', 'timed-out', 'partial', 'stopped', 'unknown',
] as const);
export type EngineStateMarkKind = typeof ENGINE_STATE_MARK_KINDS[number];
export type EngineStateMarkSize = 12 | 14 | 16 | 20 | 24 | 32;

/** The Record keeps the table exhaustive when the engine names a new problem. */
const PROBLEM_MARK: Readonly<Record<GeneralImageEngineProblemKind, EngineStateMarkKind>> = {
  'cli-signed-out': 'signed-out', 'cli-missing': 'tool-missing', 'cli-updated': 'unknown', 'cli-not-accepted': 'unknown', 'cli-not-signed': 'refused', 'cli-answer-unknown': 'unknown', 'usage-limit': 'usage-limit', 'key-missing': 'key', 'key-refused': 'key',
  'sandbox-down': 'sandbox', 'sandbox-recovering': 'sandbox', offline: 'offline', 'provider-refused': 'refused', 'timed-out': 'timed-out',
};

type MarkView = Pick<GeneralImageTaskView, 'phase' | 'terminalReason' | 'engineProblem' | 'candidates' | 'steps'>;

/** The engine's problem, read only on the stop it was set with (as the headline's words are), so it is never an older stop's. */
function currentProblem(view: MarkView): GeneralImageEngineProblemKind | null {
  return view.terminalReason === 'provider-unavailable' && view.engineProblem ? view.engineProblem.kind : null;
}

/** Which mark a stopped request shows, from closed values only; the headline beside it carries the meaning in words. */
export function engineStateMarkKind(view: MarkView): EngineStateMarkKind {
  const problem = currentProblem(view);
  if (problem) return PROBLEM_MARK[problem];
  if (view.phase === 'stopped' || view.terminalReason === 'stopped') return 'stopped';
  // A `partial` end that delivered nothing is presented as a request that could not finish, so it is not "part done".
  if (view.phase === 'partial' && (view.candidates.length > 0 || view.steps.length > 0)) return 'partial';
  if (view.phase === 'expired' || view.terminalReason === 'expired' || view.terminalReason === 'deadline-none') return 'timed-out';
  if (view.terminalReason === 'variants-partial' && view.phase !== 'partial') return 'partial';
  return 'unknown';
}

/** True when the thing the mark shows is not there at all (a key that was never added), so its outline is dashed. */
export function engineStateMarkAbsent(view: MarkView): boolean {
  return currentProblem(view) === 'key-missing';
}

const RING = <circle data-draw="" cx="8" cy="8" r={ASK_RING_RADIUS} />;
/** The engine signal's three arcs (50 degrees either side of up), scaled to radius 2.5, 5 and 7.5 about (8, 12.5) to stay on the grid. */
const OFFLINE_ARCS = ['M6.08 10.89A2.5 2.5 0 0 1 9.92 10.89', 'M4.17 9.29A5 5 0 0 1 11.83 9.29', 'M2.25 7.68A7.5 7.5 0 0 1 13.75 7.68'];

const OFFLINE_ARCS_SMALL = ['M5.32 10.25A3.5 3.5 0 0 1 10.68 10.25', OFFLINE_ARCS[2]!];

function glyph(kind: EngineStateMarkKind, absent: boolean, small: boolean): ReactNode {
  switch (kind) {
    case 'signed-out': return <>
      <circle cx="8" cy="5.5" r="2.25" />
      <path d="M3.5 13.5A4.5 4.5 0 0 1 12.5 13.5" strokeDasharray={ABSENT_DASH} />
    </>;
    case 'tool-missing': return <>
      <rect x="2.25" y="3.25" width="11.5" height="9.5" rx="2" strokeDasharray={ABSENT_DASH} />
      <path d="M5 6.5L7 8L5 9.5" />
      <path d="M8.5 9.75H11" />
    </>;
    case 'usage-limit': return <>
      <path data-draw="" d="M3.24 11.75A5.5 5.5 0 1 1 12.76 11.75" />
      <path data-draw="" d="M8 9L12.2 6.4" />
      <path data-draw="" d="M12.68 6.1L13.53 5.58" />
    </>;
    // At 12 px the stroke is 1.67 units, so the head opens to radius 3 or its eye closes to a blob.
    case 'key': return <>
      <circle data-draw="" cx="5.25" cy="8" r={small ? 3 : 2.5} strokeDasharray={absent ? ABSENT_DASH : undefined} />
      <path data-draw="" d={small ? 'M8.25 8H13.5' : 'M7.75 8H13.5'} />
      <path data-draw="" d="M11 8V10.25" />
      <path data-draw="" d="M13.5 8V9.75" />
    </>;
    case 'sandbox': return <>
      <rect data-draw="" x="3" y="3" width="10" height="10" rx="2" />
      <path data-draw="" d="M6.75 5.75L10.5 8L6.75 10.25Z" />
    </>;
    // At 12 px two arcs: three leave no air between them under the slash.
    case 'offline': return <>
      <g opacity="0.45">{(small ? OFFLINE_ARCS_SMALL : OFFLINE_ARCS).map(d => <path key={d} data-draw="" d={d} />)}</g>
      <path data-draw="" d="M3.5 3.5L12.5 12.5" />
    </>;
    // The no-entry sign: a turned-back arrow read as Redo, a real verb in this editor.
    case 'refused': return <>
      {RING}
      <path data-draw="" d={ASK_REFUSED_BAR_PATH} />
    </>;
    case 'timed-out': return <>
      <path d="M8 2.25A5.75 5.75 0 1 1 2.25 8" />
      <path d="M2.25 8A5.75 5.75 0 0 1 8 2.25" strokeDasharray={ABSENT_DASH} />
      <path d="M8 4.75V8L10.25 9.5" />
    </>;
    case 'partial': return <>
      {RING}
      <path data-fade="" d="M8 2.25A5.75 5.75 0 0 1 8 13.75Z" fill="currentColor" fillOpacity="0.22" stroke="none" />
    </>;
    case 'stopped': return <>
      {RING}
      <rect data-fade="" x="5.75" y="5.75" width="4.5" height="4.5" rx="1.25" fill="currentColor" stroke="none" />
    </>;
    case 'unknown': return <>
      {RING}
      <path data-draw="" d="M8 4.9V8.4" />
      <circle data-fade="" cx="8" cy="10.9" r="0.9" fill="currentColor" stroke="none" />
    </>;
  }
}

/** A glyph whose meaning is its dash pattern fades in whole: drawing it on would animate the very dashes that say "absent". */
const fadesWhole = (kind: EngineStateMarkKind, absent: boolean) => kind === 'signed-out' || kind === 'tool-missing' || kind === 'timed-out' || (kind === 'key' && absent);

/**
 * The drawn mark of one kind of engine stop, on the 16-unit glyph grid. Decorative: the headline beside it carries the
 * words. It always renders its final geometry; the one-time draw-on is added after mount by the Web Animations API and
 * leaves nothing behind, so reduced motion, a hidden tab and a host without `animate` simply get the finished mark.
 */
export function EngineStateMark({ kind, absent = false, size = 20, className }: Readonly<{
  kind: EngineStateMarkKind;
  /** Only `key` reads it: the key was never added, as against refused. */
  absent?: boolean;
  size?: EngineStateMarkSize;
  /** The caller sets the colour (`text-secondary`, or `text-warn` on the warning surface). */
  className?: string;
}>) {
  const root = useRef<SVGSVGElement>(null);
  // Once per mount on purpose: a mark that changes kind in place swaps without replaying the entrance.
  useLayoutEffect(() => {
    const svg = root.current;
    if (!svg || typeof svg.animate !== 'function' || prefersReducedMotionNow() || document.visibilityState === 'hidden') return undefined;
    const running: Animation[] = [];
    const drawn = [...svg.querySelectorAll<SVGGeometryElement>('[data-draw]')];
    const restore = (path: SVGGeometryElement) => { path.removeAttribute('pathLength'); path.style.strokeDasharray = ''; };
    if (fadesWhole(svg.dataset.engineStateMark as EngineStateMarkKind, svg.dataset.engineStateMarkAbsent === 'true')) {
      running.push(svg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.enter, easing: MOTION_EASE.out }));
    } else {
      drawn.forEach((path, index) => {
        path.setAttribute('pathLength', '1');
        path.style.strokeDasharray = '1';
        // The opacity step hides the round cap a zero-length dash would show while the path waits its turn.
        const draw = path.animate([{ strokeDashoffset: 1, opacity: 0 }, { strokeDashoffset: 0.96, opacity: 1, offset: 0.04 }, { strokeDashoffset: 0, opacity: 1 }],
          { duration: MOTION_MS.arrive, delay: index * MOTION_MS.stagger, easing: MOTION_EASE.out, fill: 'backwards' });
        draw.onfinish = () => { restore(path); };
        running.push(draw);
      });
      for (const filled of svg.querySelectorAll<SVGElement>('[data-fade]')) {
        running.push(filled.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.enter, delay: drawn.length * MOTION_MS.stagger, easing: MOTION_EASE.out, fill: 'backwards' }));
      }
    }
    return () => {
      for (const animation of running) animation.cancel();
      drawn.forEach(restore);
    };
  }, []);
  return <svg ref={root} aria-hidden="true" focusable="false" viewBox="0 0 16 16" width={size} height={size}
    data-engine-state-mark={kind} data-engine-state-mark-absent={kind === 'key' && absent ? 'true' : undefined}
    className={`shrink-0 ${className ?? 'text-secondary'}`} fill="none" stroke="currentColor"
    strokeWidth={(size === 12 ? 1.25 : size === 24 ? 1.75 : size === 32 ? 2 : 1.5) * 16 / size} strokeLinecap="round" strokeLinejoin="round">
    {glyph(kind, absent, size === 12)}
  </svg>;
}
