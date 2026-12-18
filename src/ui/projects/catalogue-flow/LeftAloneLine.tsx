import { GHOST, GHOST_TOGGLE, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { LEFT_ALONE_COPY as COPY } from './leftAloneCopy';
import { LEFT_ALONE_LINE_HEIGHT } from './lookProposalLayout';

export interface LeftAloneLineProps {
  /** Photos the person took out of the look. */
  readonly leftAlone: number;
  /** Photos selected in the grid. */
  readonly selected: number;
  /** Of the selected photos, those that already have a result; Leave Alone does not act on them. */
  readonly selectedWithResult: number;
  /** The grid is narrowed to the photos left alone. */
  readonly showing: boolean;
  /** Every photo the look could cover, left alone or not. */
  readonly total: number;
  /**
   * `under-strip` is the 28 px row under the suggested look. `in-strip` is the same line inside the strip's action
   * column, in place of its small line, for a window too short for the row. `compact` is the count beside the ready
   * heading after a run.
   */
  readonly variant: 'under-strip' | 'in-strip' | 'compact';
  readonly onLeaveAlone: () => void;
  readonly onShow: () => void;
  readonly onShowAll: () => void;
  readonly onUseOnThese: () => void;
}

interface LineControl {
  readonly id: 'leave-alone' | 'show' | 'use-on-these' | 'show-all';
  readonly label: string;
  /** The accessible name: the label and the count it acts on. */
  readonly name: string;
  /** The line's one action reads as a button; the ways to look are quiet. */
  readonly quiet: boolean;
  readonly run: () => void;
}

/** Whether the line has anything to say; the strip keeps its own small line while it does not. */
export function leftAloneLineShows(input: Pick<LeftAloneLineProps, 'leftAlone' | 'selected'>): boolean {
  return input.leftAlone > 0 || input.selected > 0;
}

/**
 * One sentence and its controls, or null. A grid narrowed to the photos left alone comes first: a selection made
 * there is of photos already left alone, so offering to leave them alone would be a button that does nothing.
 */
export function leftAloneLineView(props: Omit<LeftAloneLineProps, 'variant'>): { readonly text: string; readonly controls: readonly LineControl[] } | null {
  const { leftAlone, selected, selectedWithResult, showing, total } = props;
  if (showing && leftAlone > 0) {
    const lookOnThese = COPY.lookOnThese(leftAlone);
    return { text: COPY.showing(leftAlone), controls: [
      { id: 'use-on-these', label: lookOnThese, name: COPY.named(lookOnThese, leftAlone), quiet: false, run: props.onUseOnThese },
      { id: 'show-all', label: COPY.showAll, name: COPY.named(COPY.showAll, total), quiet: true, run: props.onShowAll },
    ] };
  }
  if (selected > 0) {
    const withResult = Math.min(selected, Math.max(0, selectedWithResult));
    const acts = selected - withResult;
    const label = COPY.leaveAlone(acts);
    return { text: COPY.selected(selected, withResult),
      controls: acts > 0 ? [{ id: 'leave-alone', label, name: label, quiet: false, run: props.onLeaveAlone }] : [] };
  }
  if (leftAlone > 0) {
    const show = COPY.show(leftAlone);
    return { text: COPY.leftAlone(leftAlone, total), controls: [{ id: 'show', label: show, name: COPY.named(show, leftAlone), quiet: true, run: props.onShow }] };
  }
  return null;
}

// Inside the strip the line stands where an 11 px sentence stood, so its controls are text, not 28 px buttons.
const IN_STRIP_CONTROL = 'focus-ring rounded text-[11px] text-secondary underline decoration-dotted underline-offset-2 hover:text-primary';

/**
 * The line that says how many photos the look leaves alone, and the one place to change that. It fetches nothing and
 * holds no state: the page gives it the counts and does the work.
 */
export function LeftAloneLine(props: LeftAloneLineProps) {
  const { variant, leftAlone, showing } = props;
  if (variant === 'compact') {
    if (leftAlone <= 0) return null;
    // One toggle: pressed while the grid is narrowed, and the same press widens it again.
    return <span className="inline-flex items-center gap-1 text-[12px] text-secondary" data-left-alone-line="compact">
      <span className="tabular-nums" role="status">{COPY.compact(leftAlone)}</span>
      <button aria-label={COPY.named(COPY.compactShow, leftAlone)} aria-pressed={showing} className={GHOST_TOGGLE} data-left-alone-control="show"
        onClick={showing ? props.onShowAll : props.onShow} type="button">{COPY.compactShow}</button>
    </span>;
  }
  const view = leftAloneLineView(props);
  if (!view) return null;
  const inStrip = variant === 'in-strip';
  const quietLast = !inStrip && view.controls.at(-1)?.quiet === true;
  return <div className={inStrip ? 'flex min-h-4 flex-wrap items-baseline justify-between gap-x-2 text-[11px] leading-4 text-secondary'
    : 'flex flex-wrap items-center justify-between gap-x-3 px-3 text-[12px] text-secondary'}
    data-left-alone-line={variant} style={inStrip ? undefined : { minHeight: LEFT_ALONE_LINE_HEIGHT }}>
    <p className="min-w-0 tabular-nums" role="status">{view.text}</p>
    {/* A quiet control has no fill, so its label, not its padding, lines up with the strip's right edge. */}
    {view.controls.length ? <span className={`flex shrink-0 items-center ${inStrip ? 'gap-2' : 'gap-1'} ${quietLast ? '-mr-3' : ''}`}>
      {view.controls.map(control => <button aria-label={control.name} className={inStrip ? IN_STRIP_CONTROL : control.quiet ? GHOST : SECONDARY}
        data-left-alone-control={control.id} key={control.id} onClick={control.run} type="button">{control.label}</button>)}
    </span> : null}
  </div>;
}

export default LeftAloneLine;
