import { useEffect, useId, useRef, type RefObject } from 'react';
import type { GeneralImageRequirement } from '@/lib/automation/generalImage/types';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { generalImagePlainNote } from './generalImagePlainNotes';
import { GENERAL_IMAGE_LIVE_REQUIREMENTS_COPY as COPY, type GeneralImageLiveRequirementState } from './generalImageLiveRequirementsCopy';

/** Motion tokens this list uses; a later lane swaps the const for the shared motion module. */
const MO = { reveal: 520, tick: 220, tempo: 2400 } as const;
// Web Animations cannot read CSS variables in `easing`, so the `--ease-out` curve is spelled out here.
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';
/** Rows shown at most; past that the last row counts the rest, and Details keeps the full ledger. */
const MAX_ROWS = 4;
const GLYPH = 12;
const STROKE = (1.25 * 16) / GLYPH;
const RING = <circle cx="8" cy="8" r="5.75" />;

type Row = Readonly<{ id: string; text: string; state: GeneralImageLiveRequirementState }>;

function rowState(requirement: GeneralImageRequirement, active: ReadonlySet<string>): GeneralImageLiveRequirementState {
  if (requirement.status === 'met' || requirement.status === 'kept') return 'done';
  if (requirement.status === 'declined') return 'declined';
  return active.has(requirement.id) ? 'active' : 'open';
}

/**
 * The 12 px status mark on the shared family grid. The root carries `data-general-image-requirement-mark` so the shared
 * status glyphs can replace it later. The in-hand ring orbits only while it is mounted and motion is allowed; under
 * reduced motion no animate node exists and the dashes alone say "in progress".
 */
function RequirementMark({ state, still, tick }: Readonly<{ state: GeneralImageLiveRequirementState; still: boolean; tick: RefObject<SVGPathElement> }>) {
  const tone = state === 'done' ? 'text-success' : state === 'active' ? 'text-ask' : state === 'declined' ? 'text-muted' : 'text-secondary';
  return <svg viewBox="0 0 16 16" width={GLYPH} height={GLYPH} fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false" className={`shrink-0 ${tone}`} data-general-image-requirement-mark={state}>
    {state === 'declined' ? <path d="M5 8H11" /> : state === 'active' ? <g>
      <circle cx="8" cy="8" r="5.75" strokeDasharray="3 3.02" />
      {still ? null : <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur={`${String(MO.tempo)}ms`} repeatCount="indefinite" />}
    </g> : RING}
    {state === 'done' ? <path ref={tick} d="M5.2 8.3l2 2 3.6-4" pathLength={1} strokeDasharray={1} strokeDashoffset={0} /> : null}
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
        ? tick.current.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: MO.tick, easing: EASE_OUT, fill: 'backwards' }) : null,
      wash.current && typeof wash.current.animate === 'function'
        ? wash.current.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MO.reveal, easing: EASE_OUT }) : null,
    ];
    return () => { for (const run of runs) run?.cancel(); };
  }, [done, still]);
  const textTone = row.state === 'open' || row.state === 'active' ? 'text-primary' : row.state === 'done' ? 'text-secondary' : 'text-muted';
  return <li aria-label={COPY.row(row.text, row.state)} data-general-image-requirement-row={row.state}
    className="relative flex min-w-0 items-start gap-2 rounded text-[12px] leading-4">
    <span ref={wash} aria-hidden="true" data-general-image-requirement-wash="true"
      className="pointer-events-none absolute inset-0 rounded opacity-0" style={{ background: 'color-mix(in srgb, var(--ask) 10%, transparent)' }} />
    <span className="relative mt-0.5 inline-flex w-4 shrink-0 justify-center" aria-hidden="true"><RequirementMark state={row.state} still={still} tick={tick} /></span>
    <span className={`relative min-w-0 break-words ${textTone}`}>{row.text}</span>
  </li>;
}

/**
 * A multi-part request's parts under the step rail while the engine runs, each ticking off as the engine reports it met;
 * the one in hand (`activeRequirementIds`) carries the orbiting dashed ring. Nothing renders for a single part (the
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
  const hidden = rows.length - shown.length;
  return <section aria-labelledby={headingId} data-general-image-live-requirements="true" className="grid gap-1">
    <h4 id={headingId} className="sr-only">{COPY.heading}</h4>
    <ul role="list" className="grid gap-1">
      {shown.map(row => <RequirementRow key={row.id} row={row} still={still || reduced} />)}
      {hidden > 0 ? <li data-general-image-requirement-more="true" className="pl-6 text-[12px] leading-4 text-muted">{COPY.more(hidden)}</li> : null}
    </ul>
  </section>;
}
