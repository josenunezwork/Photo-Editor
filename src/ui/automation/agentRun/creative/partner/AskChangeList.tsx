import { useId, useRef, useState, type CSSProperties } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_BARE_CROSS_PATH } from '@/ui/primitives/askGlyphs';
import { ChevronRight } from 'lucide-react';
import { BUTTON_ICON_MINI } from '@/ui/primitives/buttonStyles';
import { ASK_COPY, askWithdrawLabel } from './askCopy';
import { ASK_CHANGE_LIST_COPY } from './askChangeListCopy';
import { ASK_STEP_COPY } from './askStepCopy';
import { reducedMotionNow } from './PartialTally';
import { ASK_RING_RADIUS } from '@/ui/primitives/askSpark';
import { MOTION_EASE, MOTION_MS, MOTION_STAGGER_STEPS } from '@/ui/primitives/motion';

/** 1.25 screen px at 12 px on the 16-unit grid. */
const GLYPH_STROKE = 1.25 * 16 / 12;

/** A part of the request the draft has not done. `onWithdraw` is null where withdrawing is not offered for it. */
export interface AskChangeOpenRow {
  readonly id: string;
  readonly wording: string;
  /** Why it is open, in Ask's words; carried by the row's tooltip and read by screen readers. */
  readonly note: string;
  readonly onWithdraw: (() => void) | null;
  /** Left open by a request before the latest one: two or more of these fold into one line. */
  readonly earlier?: boolean;
}

export interface AskChangeListProps {
  readonly open: readonly AskChangeOpenRow[];
  readonly withdrawEnabled: boolean;
  /** Puts an open row's words in the box (Put in Box's guards); without it the rows only say what is open. */
  readonly onAnswer?: ((words: string, owner: HTMLButtonElement) => void) | undefined;
  /** Why words cannot go in the box right now; the rows are then disabled and titled with it. */
  readonly answerDisabledReason?: string | null;
}

function glyphProps(mark: string) {
  return { 'data-ask-change-mark': mark, width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
    strokeWidth: GLYPH_STROKE, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false } as const;
}

/** The shared ring in Ask's hue; its centre fills while the row is hovered or focused. */
function OpenMark() {
  return <svg {...glyphProps('open')} className="text-ask">
    <circle cx="8" cy="8" r={ASK_RING_RADIUS} />
    <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none"
      className="opacity-0 transition-opacity duration-[var(--mo-swap)] ease-out group-hover:opacity-100 group-focus-within:opacity-100" />
  </svg>;
}

function CrossMark() {
  return <svg {...glyphProps('withdraw')}><path d={ASK_BARE_CROSS_PATH} /></svg>;
}

const ROW_CLASS = 'group relative grid min-h-7 min-w-0 grid-cols-[12px_1fr_auto] items-center gap-2 rounded-sm px-1 transition-colors duration-150';
const LIST_CLASS = 'grid min-w-0 divide-y divide-border empty:hidden';
const HEADING_CLASS = 'flex h-7 min-w-0 items-center gap-2 px-1 text-[11px] font-medium leading-4 text-secondary';

/**
 * The parts of the request the draft on the photo has not done, as one quiet list under Ask's reply: each in Ask's
 * hue with a one-click withdraw. What the draft did do is the step stack's rows, so nothing is listed twice.
 * Mount it unconditionally: rows on screen when it mounts stay still, rows added later arrive with a short stagger.
 */
export function AskChangeList({ open, withdrawEnabled, onAnswer, answerDisabledReason = null }: AskChangeListProps) {
  const reduced = usePrefersReducedMotion();
  const earlierId = useId();
  const [earlierOpen, setEarlierOpen] = useState(false);
  const ghosts = useRef<HTMLDivElement>(null);
  const atMount = useRef<ReadonlySet<string> | null>(null);
  atMount.current ??= new Set(open.map(row => `o:${row.id}`));
  // A row's stagger is fixed when it first appears, so a later render cannot move its delay and replay it.
  const delays = useRef(new Map<string, number>());
  let fresh = 0;
  const entrance = (key: string): Readonly<{ className: string; style?: CSSProperties }> => {
    if (atMount.current?.has(key) || reduced) return { className: '' };
    let delay = delays.current.get(key);
    if (delay === undefined) {
      delay = Math.min(fresh, MOTION_STAGGER_STEPS - 1) * MOTION_MS.stagger;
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
      { duration: MOTION_MS.exit, easing: MOTION_EASE.in, fill: 'forwards' });
    exit.onfinish = () => copy.remove();
    exit.oncancel = () => copy.remove();
  };

  if (open.length === 0) return <div ref={ghosts} hidden />;
  const earlier = open.filter(row => row.earlier);
  const folded = earlier.length >= 2;
  const openRow = (row: AskChangeOpenRow) => {
    const motion = entrance(`o:${row.id}`);
    const withdraw = row.onWithdraw;
    return <li key={row.id} className={`${ROW_CLASS} hover:bg-ask-muted focus-within:bg-ask-muted${motion.className}`} style={motion.style}>
      <OpenMark />
      <div className="grid min-w-0">
      {onAnswer ? <button type="button" data-ask-change-answer="true" aria-label={ASK_CHANGE_LIST_COPY.answerOpen(row.wording)}
        title={answerDisabledReason ?? ASK_CHANGE_LIST_COPY.answerOpen(row.wording)} disabled={answerDisabledReason !== null}
        onClick={event => onAnswer(row.wording, event.currentTarget)}
        className="focus-ring min-w-0 break-words rounded-sm text-left text-[13px] leading-5 text-primary disabled:cursor-not-allowed">{row.wording}</button>
        : <span className="min-w-0 break-words text-[13px] leading-5 text-primary">{row.wording}</span>}
      {row.note ? <span className="min-w-0 break-words text-[11px] leading-4 text-secondary">{row.note}</span> : null}
      </div>
      {/* CP1 §5: removes only this clause; the same correction a person could type, as one control. */}
      {withdraw ? <button type="button" title={ASK_COPY.withdraw} aria-label={askWithdrawLabel(row.wording)} disabled={!withdrawEnabled}
        onClick={event => { const owner = event.currentTarget.closest('li'); withdraw(); dismiss(owner); }}
        className={BUTTON_ICON_MINI}>
        <CrossMark /><span className="sr-only">{ASK_COPY.withdraw}</span>
      </button> : null}
    </li>;
  };
  return <div data-ask-change-list="true" className="relative grid min-w-0 gap-1">
    <section aria-label={ASK_STEP_COPY.notDone} data-ask-unmet-steps="true" className="grid min-w-0">
      <h3 className={HEADING_CLASS}>{ASK_STEP_COPY.notDone}</h3>
      {folded ? <button type="button" data-ask-unmet-earlier="true" aria-expanded={earlierOpen} aria-controls={earlierOpen ? earlierId : undefined}
        onClick={() => setEarlierOpen(value => !value)}
        className="focus-ring flex min-h-7 min-w-0 items-center gap-2 rounded-sm px-1 text-left text-[13px] leading-5 text-secondary transition-colors duration-150 hover:bg-button-fill">
        <ChevronRight aria-hidden="true" size={12} strokeWidth={1.5} absoluteStrokeWidth className={`shrink-0 transition-transform duration-150 motion-reduce:transition-none ${earlierOpen ? 'rotate-90' : ''}`} />
        <span className="min-w-0">{ASK_CHANGE_LIST_COPY.earlier(earlier.length)}</span>
      </button> : null}
      {folded && earlierOpen ? <ul id={earlierId} className={LIST_CLASS}>{earlier.map(openRow)}</ul> : null}
      <ul className={LIST_CLASS}>{(folded ? open.filter(row => !row.earlier) : open).map(openRow)}</ul>
    </section>
    <div ref={ghosts} aria-hidden="true" className="pointer-events-none absolute inset-0" />
  </div>;
}
