import type { ProjectMethodResultRow } from './projectMethodFlow';

type LensRow = Pick<ProjectMethodResultRow, 'ordinal' | 'state' | 'enlargement' | 'enlargementLabel' | 'marginAdjusted' | 'marginTextLeftOut' | 'markAction'>;

/**
 * True when the Look did something to a Ready photo that a person would want to see:
 * it removed or replaced a mark, enlarged the product, moved the margin, or left margin text out.
 * Reads only fields the rows already carry; it never decides what Keep All Ready keeps.
 */
export function isUnusualReadyRow(row: LensRow): boolean {
  if (row.state !== 'changed') return false;
  return row.markAction === 'removed'
    || row.markAction === 'replaced'
    || row.marginTextLeftOut === true
    || row.marginAdjusted === true
    || (typeof row.enlargement === 'number' && row.enlargement > 1 && Boolean(row.enlargementLabel));
}

/** Ordinals of Ready photos that look unusual, for the Unusual view. */
export function unusualReadyOrdinals(rows: readonly LensRow[]): ReadonlySet<number> {
  return new Set(rows.filter(isUnusualReadyRow).map(row => row.ordinal));
}
