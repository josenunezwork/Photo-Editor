import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { SECONDARY, SECTION_HEADING } from '@/ui/projects/projectButtonStyles';
import { FIRST_ROW_COPY as COPY } from './firstRowCopy';
import type { FirstRowView } from './useFirstRow';

/** A first-row tile's width where the pane has room: ten of them and nine 8 px gaps are 1,112 px. */
export const FIRST_ROW_TILE_WIDTH = 104;
/**
 * The narrowest a first-row tile gets before the row scrolls sideways instead: the longest caption ("Your usual
 * choice", 93 px at 11 px) still fits on its one line inside the tile's border and 2 px insets, and ten tiles fit
 * the pane of a 1280 px window.
 */
export const FIRST_ROW_TILE_MIN_WIDTH = 99;

export interface FirstRowProps<T extends { readonly id: string }> {
  readonly view: FirstRowView<T>;
  /** The page's own tile at the size given; the page passes the caption through the tile's caption slot. */
  readonly renderTile: (photo: T) => ReactNode;
  readonly onLookThrough: (opener: HTMLElement) => void;
}

/**
 * The results to look at first after a run, between the need-you lines and the grid: a heading, up to ten small
 * tiles on one line each under one caption, and a line that says how many ready results follow. The line never wraps:
 * the tiles give up a few pixels each to fit a narrower pane, and past that the line scrolls sideways, so what follows
 * the row stays where it was. With too few ready results for a
 * row there is the ready count over one button that opens the look-through instead. It draws what `useFirstRow` decided and decides nothing:
 * no order, no count and no caption is worked out here, so the row cannot say more than the plan does.
 */
export function FirstRow<T extends { readonly id: string }>({ view, renderTile, onLookThrough }: FirstRowProps<T>): ReactElement | null {
  if (view.mode === 'none') return null;
  if (view.mode === 'button') {
    return <section aria-label={COPY.region} className="mt-2" data-first-row="button">
      {/* The button names only the spot checks, so the heading counts them beside the ready results: two numbers, each named. */}
      <h3 className={`mb-1 px-0.5 leading-4 tabular-nums ${SECTION_HEADING}`} data-first-row-heading="true"><span>{COPY.heading(view.ready).count}</span>{COPY.picked(view.spotChecks)}</h3>
      <button type="button" className={SECONDARY} data-first-row-look-through="true"
        onClick={event => { onLookThrough(event.currentTarget); }}>{COPY.lookThrough(view.spotChecks)}</button>
    </section>;
  }
  const heading = COPY.heading(view.ready);
  return <section aria-label={COPY.region} className="mt-2" data-first-row="row">
    <h3 className={`mb-1 px-0.5 leading-4 tabular-nums ${SECTION_HEADING}`} data-first-row-heading="true">
      <span>{heading.count}</span>{heading.rest}
    </h3>
    {/* The 2 px of padding (taken back by the margin) is room for a selected tile's ring inside the scrolling box. */}
    <div className="-m-0.5 grid items-start gap-2 overflow-x-auto overflow-y-hidden p-0.5" data-first-row-tiles="true"
      style={{ gridTemplateColumns: `repeat(${view.row.length}, minmax(${FIRST_ROW_TILE_MIN_WIDTH}px, ${FIRST_ROW_TILE_WIDTH}px))` }}>
      {/* Each tile arrives a step after the one before it; `mo-reveal` stops counting at the fifth and is still under reduced motion. */}
      {view.row.map((photo, index) => <div key={photo.id} className="mo-reveal min-w-0"
        style={{ '--mo-i': index } as CSSProperties} data-first-row-tile={photo.id}>
        {renderTile(photo)}
      </div>)}
    </div>
    {/* With every ready result in the row nothing follows, and a line counting none would say nothing. */}
    {view.others > 0 ? <p className="mt-2 flex items-center gap-3 text-[11px] leading-4 text-muted tabular-nums" data-first-row-divider="true">
      <span aria-hidden="true" className="flex-1 border-t border-hairline" />
      {COPY.theOther(view.others)}
      <span aria-hidden="true" className="flex-1 border-t border-hairline" />
    </p> : null}
  </section>;
}
