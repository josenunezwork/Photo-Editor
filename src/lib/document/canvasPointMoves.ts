import type { Point, Size } from '@/model/types';
import { withoutCoverage, type SavedSelection } from '@/model/SavedSelection';
import type { Command } from '@/state/history';

import type { DocumentGeometryPlan } from './documentGeometry';
import { layingPixelsAnew, photoPixelMoves } from './layerPixelRecord';

// A crop, Image Size, Canvas Size, turn or flip moves every point of the picture. What a person has drawn but not
// finished, such as a Pen path, lives outside the document, so it learns from here how each such step moved it.

export type PointMap = (point: Point) => Point;

export interface CanvasPointMove {
  readonly from: Size;
  readonly to: Size;
  readonly forward: PointMap;
  readonly back: PointMap;
}

const moves = new WeakMap<Command, CanvasPointMove>();
let publishing = null as CanvasPointMove | null;
let publishingSelections = null as ((records: readonly SavedSelection[]) => SavedSelection[]) | null;

/** Every whole-photo step is affine, so three points tell the way back. */
function inverseOf(map: PointMap): PointMap {
  const o = map({ x: 0, y: 0 }), u = map({ x: 1, y: 0 }), v = map({ x: 0, y: 1 });
  const a = u.x - o.x, b = u.y - o.y, c = v.x - o.x, d = v.y - o.y;
  const det = a * d - b * c;
  return ({ x, y }) => ({ x: (d * (x - o.x) - c * (y - o.y)) / det, y: (a * (y - o.y) - b * (x - o.x)) / det });
}

/** What a step on the whole photo must say of itself to be published. */
export type PointMovePlan = Pick<DocumentGeometryPlan, 'expectedDocument' | 'outputSize' | 'mapPoint' | 'operation' | 'resourceEntries' | 'selectionOperation' | 'moveSavedSelections'>;

const movedAhead = new WeakMap<PointMovePlan, { readonly records: readonly SavedSelection[]; readonly moved: SavedSelection[] }>();

/** Where `records` go with `plan`, worked out before its commit. Used only while they are still what the photo has saved. */
export function holdMovedSavedSelections(plan: PointMovePlan, records: readonly SavedSelection[], moved: SavedSelection[]): void {
  movedAhead.set(plan, { records, moved });
}

/** Runs the synchronous commit of a whole-photo step, and ties the way its points moved to the History step it makes. */
export function publishPointMove<Result>(
  plan: PointMovePlan,
  publish: () => Result,
): Result {
  const { expectedDocument: { width: w, height: h }, outputSize, mapPoint } = plan;
  publishing = { from: { w, h }, to: outputSize, forward: mapPoint, back: inverseOf(mapPoint) };
  const ahead = movedAhead.get(plan);
  publishingSelections = (records) => (ahead?.records === records ? ahead.moved : plan.moveSavedSelections(records, { w, h }, plan.selectionOperation));
  try {
    return layingPixelsAnew(photoPixelMoves(plan), publish)();
  } finally {
    publishing = null;
    publishingSelections = null;
  }
}

/**
 * Runs the synchronous commit of a step after which no point of the photo has one known place, such as Content-Aware
 * Scale: no saved selection can go along, so each keeps its name and covers nothing until Undo.
 */
export function publishUnevenMove<Result>(to: Size, publish: () => Result): Result {
  publishingSelections = (records) => records.map((record) => withoutCoverage(record, to.w, to.h));
  try {
    return publish();
  } finally {
    publishingSelections = null;
  }
}

/** The canvas calls this for a step just put on top of History: published with a move, the step carries it from now on. */
export function tiePointMove(command: Command): void {
  if (publishing && !moves.has(command)) moves.set(command, publishing);
}

/** Whether the step being published now moves every point of the picture. */
export const isPublishingPointMove = (): boolean => publishing !== null;

/** How the step being published now moves what the photo's saved selections cover, or null when it moves no point. */
export const publishingSavedSelectionMove = (): typeof publishingSelections => publishingSelections;

export const canvasPointMoveOf = (command: Command): CanvasPointMove | null => moves.get(command) ?? null;
