import type { Guide, GuideOrientation } from '@/model/Guide';
import type { Point, Size } from '@/model/types';

import type { GuideLine } from './guideLayout';

export interface GuideBounds {
  width: number;
  height: number;
}

export interface GuideRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type GuideFlipAxis = 'horizontal' | 'vertical';
export type LayerGuideSnapEdge = 'start' | 'center' | 'end';

export interface GuideSnapMatch {
  delta: number;
  distancePx: number;
  guide: Guide;
  position: number;
}

export interface LayerGuideSnapCandidate {
  edge: LayerGuideSnapEdge;
  position: number;
}

export interface LayerGuideSnapMatch extends GuideSnapMatch {
  edge: LayerGuideSnapEdge;
  targetPosition: number;
}

export interface LayerGuideSnapResult {
  horizontal: LayerGuideSnapMatch | null;
  offset: Point;
  vertical: LayerGuideSnapMatch | null;
}

export const DEFAULT_GUIDE_SNAP_THRESHOLD_PX = 6;

/**
 * What a screen reader is told about the canvas workspace. It describes ruler
 * dragging, Move-tool guide dragging, arrow-key nudging and the keys that let go of a snap:
 * four sentences that are only true while a document is on the canvas. The
 * Project Hub renders inside the same described section, so the canvas owns the
 * decision of when this sentence applies — see `guideAccessibleLabel`, its
 * per-guide sibling, in `overlay/overlayPainters.tsx`.
 */
export const CANVAS_GUIDE_INSTRUCTIONS =
  'When rulers and guides are visible, drag from the top ruler for a horizontal guide or the left ruler for a vertical guide. Use the Move tool to drag an existing guide, or double-click it to type a position. Focus a guide to nudge it with arrow keys, hold Shift to move 10 pixels, or press Delete to remove it. Hold Cmd or Ctrl while dragging a layer, or Alt while dragging a guide, to turn off snapping.';

const GUIDE_EPSILON = 1e-6;

function validBounds(bounds: GuideBounds): boolean {
  return (
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height) &&
    bounds.width >= 0 &&
    bounds.height >= 0
  );
}

export function guideAxisLength(orientation: GuideOrientation, bounds: GuideBounds): number {
  return orientation === 'vertical' ? bounds.width : bounds.height;
}

export function guidePositionInBounds(
  orientation: GuideOrientation,
  position: number,
  bounds: GuideBounds,
): boolean {
  if (!validBounds(bounds) || !Number.isFinite(position)) {
    return false;
  }

  const length = guideAxisLength(orientation, bounds);
  return position >= -GUIDE_EPSILON && position <= length + GUIDE_EPSILON;
}

export function normalizeGuidePosition(
  orientation: GuideOrientation,
  position: number,
  bounds: GuideBounds,
): number | null {
  if (!validBounds(bounds) || !Number.isFinite(position)) {
    return null;
  }

  const normalized = Math.min(guideAxisLength(orientation, bounds), Math.max(0, position));
  return Object.is(normalized, -0) ? 0 : normalized;
}

export function normalizeGuide(guide: Guide, bounds: GuideBounds): Guide | null {
  if (
    typeof guide.id !== 'string' ||
    guide.id.trim().length === 0 ||
    (guide.orientation !== 'horizontal' && guide.orientation !== 'vertical')
  ) {
    return null;
  }

  const position = normalizeGuidePosition(guide.orientation, guide.position, bounds);

  return position === null
    ? null
    : {
        id: guide.id,
        orientation: guide.orientation,
        position,
      };
}

export function normalizeGuides(guides: readonly Guide[], bounds: GuideBounds): Guide[] {
  const normalized: Guide[] = [];
  const ids = new Set<string>();

  for (const guide of guides) {
    const candidate = normalizeGuide(guide, bounds);

    if (!candidate || ids.has(candidate.id)) {
      continue;
    }

    ids.add(candidate.id);
    normalized.push(candidate);
  }

  return normalized;
}

/** The guides with one moved by `delta`, stopping at the photo's edge; null when it cannot move. */
export function nudgeGuide(
  guides: readonly Guide[],
  guideId: string,
  delta: number,
  bounds: GuideBounds,
): Guide[] | null {
  const guide = guides.find((candidate) => candidate.id === guideId);
  const position = guide ? normalizeGuidePosition(guide.orientation, guide.position + delta, bounds) : null;

  if (!guide || position === null || Math.abs(position - guide.position) < GUIDE_EPSILON) {
    return null;
  }

  return guides.map((candidate) => (candidate.id === guideId ? { ...candidate, position } : candidate));
}

export function nearestGuideSnap(
  position: number,
  orientation: GuideOrientation,
  guides: readonly Guide[],
  zoom: number,
  thresholdPx = DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
): GuideSnapMatch | null {
  if (
    !Number.isFinite(position) ||
    !Number.isFinite(zoom) ||
    zoom <= 0 ||
    !Number.isFinite(thresholdPx) ||
    thresholdPx < 0
  ) {
    return null;
  }

  let best: GuideSnapMatch | null = null;

  for (const guide of guides) {
    if (guide.orientation !== orientation || !Number.isFinite(guide.position)) {
      continue;
    }

    const distancePx = Math.abs(guide.position - position) * zoom;

    if (distancePx > thresholdPx + GUIDE_EPSILON) {
      continue;
    }

    if (!best || distancePx < best.distancePx - GUIDE_EPSILON) {
      best = {
        delta: guide.position - position,
        distancePx,
        guide,
        position: guide.position,
      };
    }
  }

  return best;
}

export function layerGuideSnapCandidates(
  rect: GuideRect,
  orientation: GuideOrientation,
): LayerGuideSnapCandidate[] {
  const start = orientation === 'vertical' ? rect.x : rect.y;
  const length = orientation === 'vertical' ? rect.w : rect.h;

  if (!Number.isFinite(start) || !Number.isFinite(length) || length < 0) {
    return [];
  }

  return [
    { edge: 'start', position: start },
    { edge: 'center', position: start + length / 2 },
    { edge: 'end', position: start + length },
  ];
}

function nearestLayerGuideSnap(
  rect: GuideRect,
  orientation: GuideOrientation,
  guides: readonly Guide[],
  zoom: number,
  thresholdPx = DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
): LayerGuideSnapMatch | null {
  let best: LayerGuideSnapMatch | null = null;

  for (const candidate of layerGuideSnapCandidates(rect, orientation)) {
    const match = nearestGuideSnap(candidate.position, orientation, guides, zoom, thresholdPx);

    if (!match) {
      continue;
    }

    if (!best || match.distancePx < best.distancePx - GUIDE_EPSILON) {
      best = {
        ...match,
        edge: candidate.edge,
        targetPosition: candidate.position,
      };
    }
  }

  return best;
}

export interface RectGuideSnap {
  dx: number;
  dy: number;
  horizontal: LayerGuideSnapMatch | null;
  vertical: LayerGuideSnapMatch | null;
}

/**
 * Snaps a box the person sees (a group's union, a free-transformed layer's
 * quad bounds) to the guides: the shift that puts its nearest edge or centre
 * on a guide, per axis, or 0 when no guide is within the threshold. The matches
 * say which guide caught it, so the canvas can mark the spot.
 */
export function snapRectToGuides(
  rect: GuideRect,
  guides: readonly Guide[],
  zoom: number,
  thresholdPx = DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
): RectGuideSnap {
  const vertical = nearestLayerGuideSnap(rect, 'vertical', guides, zoom, thresholdPx);
  const horizontal = nearestLayerGuideSnap(rect, 'horizontal', guides, zoom, thresholdPx);
  return { dx: vertical?.delta ?? 0, dy: horizontal?.delta ?? 0, horizontal, vertical };
}

/** Snaps a dragged corner: x to the nearest vertical guide, y to the nearest horizontal one. */
export function snapPointToGuides(
  point: Point,
  guides: readonly Guide[],
  zoom: number,
  thresholdPx = DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
): Point {
  return {
    x: nearestGuideSnap(point.x, 'vertical', guides, zoom, thresholdPx)?.position ?? point.x,
    y: nearestGuideSnap(point.y, 'horizontal', guides, zoom, thresholdPx)?.position ?? point.y,
  };
}

/**
 * Snaps a resize drag: only the edges `handle` moves look for a guide. The result is
 * still a drag distance, so the caller's bounds and ratio rules run after the snap.
 */
export function snapResizeDeltaToGuides(
  rect: GuideRect,
  dx: number,
  dy: number,
  handle: string,
  guides: readonly Guide[],
  zoom: number,
  thresholdPx = DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
): { dx: number; dy: number } {
  const left = handle.includes('w');
  const top = handle.includes('n');
  const edge = { x: rect.x + (left ? 0 : rect.w) + dx, y: rect.y + (top ? 0 : rect.h) + dy };
  const snapped = snapPointToGuides(edge, guides, zoom, thresholdPx);

  return {
    dx: left || handle.includes('e') ? dx + snapped.x - edge.x : dx,
    dy: top || handle.includes('s') ? dy + snapped.y - edge.y : dy,
  };
}

export function snapLayerOffsetToGuides(
  offset: Point,
  size: Size,
  guides: readonly Guide[],
  zoom: number,
  thresholdPx = DEFAULT_GUIDE_SNAP_THRESHOLD_PX,
  rotation = 0,
): LayerGuideSnapResult {
  const safeRotation = Number.isFinite(rotation) ? rotation : 0;
  const cos = Math.abs(Math.cos(safeRotation));
  const sin = Math.abs(Math.sin(safeRotation));
  const width = size.w * cos + size.h * sin;
  const height = size.w * sin + size.h * cos;
  // Layers rotate around their center. Snap the displayed axis-aligned bounds,
  // while returning a translation in the layer's unrotated offset space.
  const rect: GuideRect = {
    x: offset.x + (size.w - width) / 2,
    y: offset.y + (size.h - height) / 2,
    w: width,
    h: height,
  };
  const vertical = nearestLayerGuideSnap(rect, 'vertical', guides, zoom, thresholdPx);
  const horizontal = nearestLayerGuideSnap(rect, 'horizontal', guides, zoom, thresholdPx);

  return {
    horizontal,
    offset: {
      x: offset.x + (vertical?.delta ?? 0),
      y: offset.y + (horizontal?.delta ?? 0),
    },
    vertical,
  };
}

function guidesWithinBounds(guides: readonly Guide[], bounds: GuideBounds): Guide[] {
  if (!validBounds(bounds)) {
    return [];
  }

  return guides
    .filter((guide) => guidePositionInBounds(guide.orientation, guide.position, bounds))
    .map((guide) => ({
      ...guide,
      position: Math.min(guideAxisLength(guide.orientation, bounds), Math.max(0, guide.position)),
    }));
}

export function scaleGuides(
  guides: readonly Guide[],
  sourceBounds: GuideBounds,
  targetBounds: GuideBounds,
): Guide[] {
  if (
    !validBounds(sourceBounds) ||
    !validBounds(targetBounds) ||
    sourceBounds.width <= 0 ||
    sourceBounds.height <= 0
  ) {
    return [];
  }

  const scaleX = targetBounds.width / sourceBounds.width;
  const scaleY = targetBounds.height / sourceBounds.height;
  const transformed = normalizeGuides(guides, sourceBounds).map((guide) => ({
    ...guide,
    position: guide.position * (guide.orientation === 'vertical' ? scaleX : scaleY),
  }));

  return guidesWithinBounds(transformed, targetBounds);
}

export function cropGuides(guides: readonly Guide[], crop: GuideRect): Guide[] {
  if (
    !Number.isFinite(crop.x) ||
    !Number.isFinite(crop.y) ||
    !Number.isFinite(crop.w) ||
    !Number.isFinite(crop.h) ||
    crop.w < 0 ||
    crop.h < 0
  ) {
    return [];
  }

  const transformed = guides.map((guide) => ({
    ...guide,
    position: guide.position - (guide.orientation === 'vertical' ? crop.x : crop.y),
  }));

  return guidesWithinBounds(transformed, { width: crop.w, height: crop.h });
}

export function shiftGuidesForCanvas(
  guides: readonly Guide[],
  shift: Point,
  targetBounds: GuideBounds,
): Guide[] {
  if (!Number.isFinite(shift.x) || !Number.isFinite(shift.y)) {
    return [];
  }

  const transformed = guides.map((guide) => ({
    ...guide,
    position: guide.position + (guide.orientation === 'vertical' ? shift.x : shift.y),
  }));

  return guidesWithinBounds(transformed, targetBounds);
}

export function flipGuides(
  guides: readonly Guide[],
  axis: GuideFlipAxis,
  bounds: GuideBounds,
): Guide[] {
  const affectedOrientation: GuideOrientation = axis === 'horizontal' ? 'vertical' : 'horizontal';
  const transformed = normalizeGuides(guides, bounds).map((guide) => {
    if (guide.orientation !== affectedOrientation) {
      return guide;
    }

    return {
      ...guide,
      position: guideAxisLength(guide.orientation, bounds) - guide.position,
    };
  });

  return guidesWithinBounds(transformed, bounds);
}

export function rotateGuides90(
  guides: readonly Guide[],
  clockwise: boolean,
  sourceBounds: GuideBounds,
): Guide[] {
  if (!validBounds(sourceBounds)) {
    return [];
  }

  const transformed = normalizeGuides(guides, sourceBounds).map((guide): Guide => {
    if (guide.orientation === 'vertical') {
      return {
        ...guide,
        orientation: 'horizontal',
        position: clockwise ? guide.position : sourceBounds.width - guide.position,
      };
    }

    return {
      ...guide,
      orientation: 'vertical',
      position: clockwise ? sourceBounds.height - guide.position : guide.position,
    };
  });

  return guidesWithinBounds(transformed, { width: sourceBounds.height, height: sourceBounds.width });
}

/** The lines no guide already marks, so laying the same grid twice never stacks guides. */
export function newGuideLines(lines: readonly GuideLine[], guides: readonly GuideLine[]): GuideLine[] {
  return lines.filter((line) => !guides.some((guide) => guide.orientation === line.orientation && Math.abs(guide.position - line.position) < 1e-6));
}
