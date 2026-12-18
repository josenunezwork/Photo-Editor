import { useId } from 'react';
import { GHOST, RESERVE_LABEL } from '@/ui/projects/projectButtonStyles';
import { SINCE_COPY as COPY } from './sinceCopy';

// The need-you heading on the same grid sets the size and weight; these two read as its siblings.
const ROW = 'mt-2 flex min-h-7 items-center justify-between gap-3 px-0.5';
const HEADING = 'min-w-0 text-[12px] font-medium tabular-nums text-secondary';
// A ghost has no fill, so its label, not its padding, lines up with the grid's right edge.
const ACTION = `${GHOST} -mr-3`;

/**
 * The caption over the new photos that are ready, and the one way to walk them. The page hands in the band's own
 * count and opens the viewer; with nothing to count the caption is not drawn, and without a handler it has no button.
 */
export function NewAndReadyCaption({ count, onLookThrough }: Readonly<{ count: number; onLookThrough?: () => void }>) {
  const heading = useId();
  if (!(count > 0)) return null;
  return <div className={ROW} data-away-caption="new-and-ready">
    <h3 className={HEADING} id={heading}>{COPY.newAndReady(count)}</h3>
    {onLookThrough ? <button aria-describedby={heading} className={ACTION} data-away-action="look-through" onClick={onLookThrough} type="button">
      {COPY.lookThrough(count)}
    </button> : null}
  </div>;
}

/**
 * The caption over the photos kept before this stretch away, which the grid folds while anything new is waiting.
 * It holds no state: the page owns `open` and the folded region, and names that region's id in `controls`.
 * `exported` is the day of the newest export on record; leave it out when there is none.
 */
export function KeptEarlierCaption({ count, exported, open, onToggle, controls }: Readonly<{
  count: number;
  exported?: string;
  open: boolean;
  onToggle: () => void;
  controls?: string;
}>) {
  const heading = useId();
  if (!(count > 0)) return null;
  return <div className={ROW} data-away-caption="kept-earlier">
    <h3 className={HEADING} id={heading}>
      {COPY.keptEarlier(count)}
      {exported ? <span className="font-normal">{` · ${COPY.lastExport(exported)}`}</span> : null}
    </h3>
    <button aria-controls={controls} aria-describedby={heading} aria-expanded={open} className={ACTION} data-away-action="kept-earlier"
      onClick={onToggle} type="button">
      <span className={RESERVE_LABEL} data-reserve={open ? COPY.show : COPY.hide}>{open ? COPY.hide : COPY.show}</span>
    </button>
  </div>;
}
