import { useRef, type CSSProperties } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { askChangeKindGlyph } from './askStarterGlyphs';
import { ASK_COPY, askWithdrawLabel } from './askCopy';
import { ASK_CHANGE_LIST_COPY } from './askChangeListCopy';
import { PartialTally, reducedMotionNow } from './PartialTally';

/** Motion tokens this list uses; a later lane swaps this const for the shared motion module. */
const MO = { exit: 120, stagger: 40, staggerSteps: 5 } as const;
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';
/** 1.25 screen px at 12 px on the 16-unit grid. */
const GLYPH_STROKE = 1.25 * 16 / 12;

export type AskChangeKind = CreativeAssignmentOperationValueV1['kind'];

/** A change the draft made: the request's own words and the kind of edit, so a per-kind glyph can replace the tick. */
export interface AskChangeDoneRow {
  readonly wording: string;
  readonly kind: AskChangeKind;
}

/** A part of the request the draft has not done. `onWithdraw` is null where withdrawing is not offered for it. */
export interface AskChangeOpenRow {
  readonly id: string;
  readonly wording: string;
  /** Why it is open, in Ask's words; carried by the row's tooltip and read by screen readers. */
  readonly note: string;
  readonly onWithdraw: (() => void) | null;
}

export interface AskChangeListProps {
  readonly done: readonly AskChangeDoneRow[];
  readonly open: readonly AskChangeOpenRow[];
  /** The runtime reported a partial result for this request: the open list is headed Partial Draft. */
  readonly partial: boolean;
  readonly withdrawEnabled: boolean;
  /** Puts an open row's words in the box (Use as Draft's guards); without it the rows only say what is open. */
  readonly onAnswer?: ((words: string, owner: HTMLButtonElement) => void) | undefined;
  /** Why words cannot go in the box right now; the rows are then disabled and titled with it. */
  readonly answerDisabledReason?: string | null;
}

function glyphProps(mark: string) {
  return { 'data-ask-change-mark': mark, width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
    strokeWidth: GLYPH_STROKE, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false } as const;
}

/** The family glyph for the kind of edit that was done; the mark and kind hooks sit on a wrapper. */
function DoneMark({ kind }: Readonly<{ kind: AskChangeKind }>) {
  return <span data-ask-change-mark="done" data-ask-change-kind={kind} className="inline-flex text-secondary"><AskGlyph name={askChangeKindGlyph(kind)} size={12} /></span>;
}

/** The shared ring in Ask's hue; its centre fills while the row is hovered or focused. */
function OpenMark() {
  return <svg {...glyphProps('open')} className="text-ask">
    <circle cx="8" cy="8" r="5.75" />
    <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none"
      className="opacity-0 transition-opacity duration-[160ms] ease-out group-hover:opacity-100 group-focus-within:opacity-100" />
  </svg>;
}

function CrossMark() {
  return <svg {...glyphProps('withdraw')}><path d="M5.75 5.75L10.25 10.25M10.25 5.75L5.75 10.25" /></svg>;
}

const ROW_CLASS = 'group relative grid min-h-7 min-w-0 grid-cols-[12px_1fr_auto] items-center gap-2 rounded-sm px-1';
const HEADING_CLASS = 'flex h-7 min-w-0 items-center gap-2 px-1 text-[11px] font-medium leading-4 text-secondary';

/**
 * What the draft changed and what it has not done yet, as one quiet list under Ask's reply: done rows ticked in
 * request order, open rows under them in Ask's hue with a one-click withdraw, and a tally ring for how much was done.
 * Each list shows under the same rule the two cards it replaces had, and keeps their region names and data hooks.
 * Mount it unconditionally: rows on screen when it mounts stay still, rows added later arrive with a short stagger.
 */
export function AskChangeList({ done, open, partial, withdrawEnabled, onAnswer, answerDisabledReason = null }: AskChangeListProps) {
  const reduced = usePrefersReducedMotion();
  const ghosts = useRef<HTMLDivElement>(null);
  const atMount = useRef<ReadonlySet<string> | null>(null);
  atMount.current ??= new Set([...done.map(row => `d:${row.wording}`), ...open.map(row => `o:${row.id}`)]);
  // A row's stagger is fixed when it first appears, so a later render cannot move its delay and replay it.
  const delays = useRef(new Map<string, number>());
  let fresh = 0;
  const entrance = (key: string): Readonly<{ className: string; style?: CSSProperties }> => {
    if (atMount.current?.has(key) || reduced) return { className: '' };
    let delay = delays.current.get(key);
    if (delay === undefined) {
      delay = Math.min(fresh, MO.staggerSteps - 1) * MO.stagger;
      delays.current.set(key, delay);
    }
    fresh += 1;
    return { className: ' animate-slide-up-fade', style: delay > 0 ? { animationDelay: `${delay}ms` } : undefined };
  };

  /**
   * The withdraw runs at once; the row's dismissal plays on an inert copy in a layer React never renders into, so
   * nothing waits on it and the real row goes whenever the runtime drops the clause.
   */
  const dismiss = (row: HTMLElement | null) => {
    const layer = ghosts.current;
    if (!row || !layer || reduced || reducedMotionNow() || typeof row.animate !== 'function') return;
    const host = layer.getBoundingClientRect();
    const place = row.getBoundingClientRect();
    const copy = row.cloneNode(true) as HTMLElement;
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    Object.assign(copy.style, { position: 'absolute', margin: '0', top: `${place.top - host.top}px`, left: `${place.left - host.left}px`, width: `${place.width}px` });
    layer.append(copy);
    const exit = copy.animate([{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(4px)' }],
      { duration: MO.exit, easing: EASE_IN, fill: 'forwards' });
    exit.onfinish = () => copy.remove();
    exit.oncancel = () => copy.remove();
  };

  const showDone = done.length > 1 || (done.length > 0 && open.length > 0);
  const showOpen = open.length > 0;
  if (!showDone && !showOpen) return <div ref={ghosts} hidden />;
  const tally = <PartialTally done={done.length} total={done.length + open.length} />;
  const openHeading = partial ? ASK_COPY.partial : ASK_COPY.remaining;
  return <div data-ask-change-list="true" className="relative grid min-w-0 gap-1">
    {showDone ? <section aria-label={ASK_COPY.draftSteps} data-ask-draft-steps="true" className="grid min-w-0">
      <div className={HEADING_CLASS}>
        {tally}
        <h3 className="min-w-0 truncate">{ASK_COPY.draftSteps}</h3>
        {showOpen ? <span className="numeric ml-auto shrink-0 font-normal">{ASK_CHANGE_LIST_COPY.doneOfTotal(done.length, done.length + open.length)}</span> : null}
      </div>
      <ol className="grid min-w-0 divide-y divide-border">{done.map(row => {
        const motion = entrance(`d:${row.wording}`);
        return <li key={row.wording} className={`${ROW_CLASS}${motion.className}`} style={motion.style}>
          <DoneMark kind={row.kind} />
          <span className="min-w-0 break-words text-[13px] leading-5 text-primary">{row.wording}</span>
        </li>;
      })}</ol>
    </section> : null}
    {showOpen ? <section aria-label={ASK_COPY.remaining} data-ask-unmet-steps="true" className="grid min-w-0">
      {/* CP1 §8 / R70: "Partial Draft" is the disposition of this result, not a count of the
          clauses listed below. A clause carried in from an earlier submission that the current
          request never claimed leaves the result complete, so the list goes back to naming what
          is still to address — which is also what its own accessible name says. */}
      {showDone ? <h3 className={HEADING_CLASS}>{openHeading}</h3>
        : <div className={HEADING_CLASS}>{tally}<h3 className="min-w-0 truncate">{openHeading}</h3></div>}
      <ul className="grid min-w-0 divide-y divide-border">{open.map(row => {
        const motion = entrance(`o:${row.id}`);
        const withdraw = row.onWithdraw;
        return <li key={row.id} title={row.note} className={`${ROW_CLASS} hover:bg-ask-muted focus-within:bg-ask-muted${motion.className}`} style={motion.style}>
          <OpenMark />
          {onAnswer ? <button type="button" data-ask-change-answer="true" aria-label={ASK_CHANGE_LIST_COPY.answerOpen(row.wording)}
            title={answerDisabledReason ?? ASK_CHANGE_LIST_COPY.answerOpen(row.wording)} disabled={answerDisabledReason !== null}
            onClick={event => onAnswer(row.wording, event.currentTarget)}
            className="focus-ring min-w-0 break-words rounded-sm text-left text-[13px] leading-5 text-primary disabled:cursor-not-allowed">{row.wording}</button>
            : <span className="min-w-0 break-words text-[13px] leading-5 text-primary">{row.wording}</span>}
          <span className="sr-only">{row.note}</span>
          {/* CP1 §5: removes only this clause; the same correction a person could type, as one control. */}
          {withdraw ? <button type="button" title={ASK_COPY.withdraw} aria-label={askWithdrawLabel(row.wording)} disabled={!withdrawEnabled}
            onClick={event => { const owner = event.currentTarget.closest('li'); withdraw(); dismiss(owner); }}
            className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary opacity-0 hover:bg-hover hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 disabled:cursor-not-allowed disabled:text-muted [@media(hover:none)]:opacity-100">
            <CrossMark /><span className="sr-only">{ASK_COPY.withdraw}</span>
          </button> : null}
        </li>;
      })}</ul>
    </section> : null}
    <div ref={ghosts} aria-hidden="true" className="pointer-events-none absolute inset-0" />
  </div>;
}
