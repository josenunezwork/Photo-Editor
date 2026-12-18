import type { ReactElement, ReactNode } from 'react';
import { SECONDARY } from '@/ui/projects/projectButtonStyles';
import { FIRST_ROW_COPY as COPY } from './firstRowCopy';
import type { FirstRowView } from './useFirstRow';

/** A first-row tile's width. Ten of them and nine 8 px gaps are 1,112 px: one line in a pane that wide, wrapped in a narrower one. */
export const FIRST_ROW_TILE_WIDTH = 104;

/** The page's small uppercase heading (Details uses the same), without a margin: the heading line carries it. */
const COUNT = 'text-[11px] font-medium uppercase tracking-wide text-secondary';

export interface FirstRowProps<T extends { readonly id: string }> {
  readonly view: FirstRowView<T>;
  /** The page's own tile at the size given; the page passes the caption through the tile's caption slot. */
  readonly renderTile: (photo: T) => ReactNode;
  readonly onLookThrough: (opener: HTMLElement) => void;
}

/**
 * The results to look at first after a run, between the need-you lines and the grid: a heading, up to ten small
 * tiles each under one caption, and a line that says how many ready results follow. With too few ready results for a
 * row there is one button that opens the look-through instead. It draws what `useFirstRow` decided and decides nothing:
 * no order, no count and no caption is worked out here, so the row cannot say more than the plan does.
 */
export function FirstRow<T extends { readonly id: string }>({ view, renderTile, onLookThrough }: FirstRowProps<T>): ReactElement | null {
  if (view.mode === 'none') return null;
  if (view.mode === 'button') {
    return <section aria-label={COPY.region} className="mt-2" data-first-row="button">
      <button type="button" className={SECONDARY} data-first-row-look-through="true"
        onClick={event => { onLookThrough(event.currentTarget); }}>{COPY.lookThrough(view.spotChecks)}</button>
    </section>;
  }
  const heading = COPY.heading(view.ready);
  return <section aria-label={COPY.region} className="mt-2" data-first-row="row">
    <h3 className="mb-1 px-0.5 text-[11px] leading-4 text-secondary tabular-nums" data-first-row-heading="true">
      <span className={COUNT}>{heading.count}</span>{heading.rest}
    </h3>
    <div className="flex flex-wrap items-start gap-2" data-first-row-tiles="true">
      {view.row.map(photo => <div key={photo.id} className="shrink-0" style={{ width: FIRST_ROW_TILE_WIDTH }} data-first-row-tile={photo.id}>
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
