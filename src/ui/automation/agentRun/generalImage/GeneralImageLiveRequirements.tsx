import { useEffect, useId, useRef, type RefObject } from 'react';
import type { GeneralImageRequirement } from '@/lib/automation/generalImage/types';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { generalImagePlainNote } from './generalImagePlainNotes';
import { GENERAL_IMAGE_LIVE_REQUIREMENTS_COPY as COPY, type GeneralImageLiveRequirementState } from './generalImageLiveRequirementsCopy';
import { ASK_RING_RADIUS, ASK_TICK_PATH } from '@/ui/primitives/askSpark';

/** Rows shown at most; past that the last row counts the rest, and Details keeps the full ledger. */
const MAX_ROWS = 4;
const GLYPH = 12;
const STROKE = (1.25 * 16) / GLYPH;
const RING = <circle cx="8" cy="8" r={ASK_RING_RADIUS} />;

type Row = Readonly<{ id: string; text: string; state: GeneralImageLiveRequirementState }>;

function rowState(requirement: GeneralImageRequirement, active: ReadonlySet<string>): GeneralImageLiveRequirementState {
  if (requirement.status === 'met' || requirement.status === 'kept') return 'done';
  if (requirement.status === 'declined') return 'declined';
  return active.has(requirement.id) ? 'active' : 'open';
}

/**
 * The 12 px status mark on the shared family grid. The root carries `data-general-image-requirement-mark` so the shared
 * status glyphs can replace it later. The part in hand is a still dashed ring in the Ask hue: the rail's live glyph
 * above it is the column's one loop, and the dashes alone say "in progress".
 */
function RequirementMark({ state, tick }: Readonly<{ state: GeneralImageLiveRequirementState; tick: RefObject<SVGPathElement> }>) {
  const tone = state === 'done' ? 'text-success' : state === 'active' ? 'text-ask' : state === 'declined' ? 'text-muted' : 'text-secondary';
  return <svg viewBox="0 0 16 16" width={GLYPH} height={GLYPH} fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false" className={`shrink-0 ${tone}`} data-general-image-requirement-mark={state}>
    {state === 'declined' ? <path d="M5 8H11" /> : state === 'active' ? <circle cx="8" cy="8" r={ASK_RING_RADIUS} strokeDasharray="3 3.02" /> : RING}
    {state === 'done' ? <path ref={tick} d={ASK_TICK_PATH} pathLength={1} strokeDasharray={1} strokeDashoffset={0} /> : null}
  </svg>;
}

function RequirementRow({ row, still }: Readonly<{ row: Row; still: boolean }>) {
  const tick = useRef<SVGPathElement>(null);
  const wash = useRef<HTMLSpanElement>(null);
  const done = row.state === 'done';
  // Seeded with the first render's state, so a row that mounts already met never plays the tick or the wash.
  const wasDone = useRef(done);
  useEffect(() => {
    const turnedDone = done && !wasDone.current;
    wasDone.current = done;
    if (!turnedDone || still) return;
    const runs = [
      tick.current && typeof tick.current.animate === 'function'
        ? tick.current.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: MOTION_MS.tick, easing: MOTION_EASE.out, fill: 'backwards' }) : null,
      wash.current && typeof wash.current.animate === 'function'
        ? wash.current.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION_MS.reveal, easing: MOTION_EASE.out }) : null,
    ];
    return () => { for (const run of runs) run?.cancel(); };
  }, [done, still]);
  const textTone = row.state === 'open' || row.state === 'active' ? 'text-primary' : row.state === 'done' ? 'text-secondary' : 'text-muted';
  return <li aria-label={COPY.row(row.text, row.state)} data-general-image-requirement-row={row.state}
    className="relative flex min-w-0 items-start gap-2 rounded text-[12px] leading-4">
    <span ref={wash} aria-hidden="true" data-general-image-requirement-wash="true"
      className="pointer-events-none absolute inset-0 rounded opacity-0" style={{ background: 'color-mix(in srgb, var(--ask) 10%, transparent)' }} />
    <span className="relative mt-0.5 inline-flex w-4 shrink-0 justify-center" aria-hidden="true"><RequirementMark state={row.state} tick={tick} /></span>
    <span className={`relative min-w-0 break-words ${textTone}`}>{row.text}</span>
  </li>;
}

/**
 * A multi-part request's parts under the step rail while the engine runs, each ticking off as the engine reports it met;
 * the one in hand (`activeRequirementIds`) carries the dashed ring. Nothing renders for a single part (the
 * quote already shows it) or before the planner has stated any part itself (`basis === 'model'`).
 */
export function GeneralImageLiveRequirements({ requirements, activeRequirementIds, still = false }: Readonly<{
  requirements: readonly GeneralImageRequirement[];
  activeRequirementIds: readonly string[];
  still?: boolean;
}>) {
  const headingId = useId();
  const reduced = usePrefersReducedMotion();
  if (!requirements.some(requirement => requirement.basis === 'model')) return null;
  const active = new Set(activeRequirementIds);
  const rows: Row[] = requirements.flatMap(requirement => {
    const text = generalImagePlainNote(requirement.text);
    return text ? [{ id: requirement.id, text, state: rowState(requirement, active) }] : [];
  });
  if (rows.length < 2) return null;
  // Past the cap the part in hand always keeps its row; the rest fill in list order.
  const kept = new Set([...rows.filter(row => row.state === 'active'), ...rows.filter(row => row.state !== 'active')].slice(0, MAX_ROWS - 1).map(row => row.id));
  const shown = rows.length > MAX_ROWS ? rows.filter(row => kept.has(row.id)) : rows;
  const doneCount = rows.filter(row => row.state === 'done').length;
  const hidden = rows.length - shown.length;
  return <section aria-labelledby={headingId} data-general-image-live-requirements="true" className="grid gap-1">
    <div className="flex items-baseline justify-between gap-2">
      <h4 id={headingId} className="text-[11px] leading-4 text-secondary">{COPY.heading}</h4>
      {/* Each row already says its own state aloud, so the count is for the eye; a new count fades in once. */}
      {doneCount > 0 ? <span key={doneCount} aria-hidden="true" data-general-image-requirement-count="true" className="numeric shrink-0 text-[11px] leading-4 tabular-nums text-secondary animate-fade-in motion-reduce:animate-none">{COPY.progress(doneCount, rows.length)}</span> : null}
    </div>
    <ul role="list" className="grid gap-1">
      {shown.map(row => <RequirementRow key={row.id} row={row} still={still || reduced} />)}
      {hidden > 0 ? <li data-general-image-requirement-more="true" className="pl-6 text-[12px] leading-4 text-muted">{COPY.more(hidden)}</li> : null}
    </ul>
  </section>;
}
