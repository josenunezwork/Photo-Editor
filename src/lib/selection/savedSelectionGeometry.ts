import type { Size } from '@/model/types';
import { createSavedSelection, decodeSavedSelectionCoverage, savedSelectionToSelection, type SavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { withoutCoverage } from '@/state/savedSelectionHistory';

import { materializeSelectionGeometry, planSelectionGeometry, type SelectionGeometryOperation } from './selectionGeometry';

// The live selection moves with the photo as part of the document. A saved one lies beside the document, so each step on
// the whole photo moves it here, by the same maths.

type Corner = { readonly x: number; readonly y: number };

const moved = (selection: Selection, operation: SelectionGeometryOperation): Selection => {
  const plan = planSelectionGeometry(selection, operation);
  return plan ? materializeSelectionGeometry(plan) : selection;
};

/** Where the covered box lies after a flip or a turn of a photo of size `from`. */
function turnedCorner({ x, y, w, h }: SavedSelection['bounds'], from: Size, kind: SelectionGeometryOperation['kind']): Corner {
  const right = from.w - x - w, below = from.h - y - h;
  switch (kind) {
    case 'flip-horizontal': return { x: right, y };
    case 'flip-vertical': return { x, y: below };
    case 'rotate-180': return { x: right, y: below };
    case 'rotate-90-cw': return { x: below, y: x };
    default: return { x: y, y: right };
  }
}

/** `box` lies at `corner` of the photo after the step. */
function recordOf(record: SavedSelection, box: Selection, corner: Corner, to: Size): SavedSelection | null {
  const stored = createSavedSelection({ id: record.id, name: record.name, selection: box });
  return stored && Object.freeze({ ...stored, width: to.w, height: to.h, bounds: { ...stored.bounds, x: corner.x + stored.bounds.x, y: corner.y + stored.bounds.y } });
}

function moveRecord(record: SavedSelection, from: Size, to: Size, operation: SelectionGeometryOperation): SavedSelection | null {
  const resamples = operation.kind === 'scale'
    || (operation.kind === 'crop' && (Boolean(operation.angle) || Boolean(operation.tip) || (operation.scale ?? 1) !== 1));
  if (resamples || record.width !== from.w || record.height !== from.h) {
    const whole = savedSelectionToSelection(record, from.w, from.h);
    return whole && recordOf(record, moved(whole, operation), { x: 0, y: 0 }, to);
  }
  // Every other step moves whole pixels, so the covered box alone is enough: the whole photo would be 4 bytes a pixel, twice.
  const { x, y, w, h } = record.bounds;
  const coverage = decodeSavedSelectionCoverage(record);
  if (!coverage) return null;
  const box = createSelectionFromNormalizedMask(w, h, coverage, record.feather);
  if (operation.kind !== 'crop' && operation.kind !== 'resize') return recordOf(record, moved(box, operation), turnedCorner(record.bounds, from, operation.kind), to);
  const left = x + operation.offset.x, top = y + operation.offset.y;
  const corner = { x: Math.max(0, left), y: Math.max(0, top) };
  const width = Math.min(to.w, left + w) - corner.x, height = Math.min(to.h, top + h) - corner.y;
  if (width <= 0 || height <= 0) return null;
  return recordOf(record, moved(box, { kind: 'crop', width, height, offset: { x: left - corner.x, y: top - corner.y } }), corner, to);
}

/**
 * The photo's saved selections after `operation` on a photo of size `from`. One that lies wholly outside the new frame, or
 * is too large to store, keeps its name and covers nothing: the step on the photo never fails because of it.
 */
export function moveSavedSelections(records: readonly SavedSelection[], from: Size, operation: SelectionGeometryOperation): SavedSelection[] {
  const to = 'width' in operation ? { w: operation.width, h: operation.height }
    : operation.kind === 'rotate-90-cw' || operation.kind === 'rotate-90-ccw' ? { w: from.h, h: from.w } : from;
  return records.map((record) => {
    let next: SavedSelection | null = null;
    try { next = moveRecord(record, from, to, operation); } catch { /* No memory for this one. */ }
    return next ?? withoutCoverage(record, to.w, to.h);
  });
}
