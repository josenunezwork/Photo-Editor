import { memo } from 'react';

/** The id of a photo's cell, by its place in its grid. Never built from a photo or product id, which may hold a space. */
export const projectGridCellId = (gridId: string, index: number): string => `${gridId}-cell-${index.toString()}`;

/**
 * One row of a photo grid, for a screen reader only. The tiles flow in a flat CSS grid (or are placed by hand), so no
 * element wraps a row; this one claims its cells with `aria-owns`. Do not wrap the tiles in real rows instead: every
 * tile after a removed photo would change parent and remount, and `role="row"` around a tile makes it a boundary that
 * swallows the page's shortcuts (`shortcutBoundaries.ts`).
 */
export const ProjectGridRow = memo(function ProjectGridRow({ gridId, row, start, end }: {
  gridId: string;
  /** Zero-based, counted over the whole grid and not only its mounted rows. */
  row: number;
  start: number;
  end: number;
}) {
  const cells = Array.from({ length: Math.max(0, end - start) }, (_, offset) => projectGridCellId(gridId, start + offset));
  return <div aria-owns={cells.join(' ')} aria-rowindex={row + 1} className="sr-only" role="row" />;
});
