import {
  DEFAULT_GUIDE_SNAP_THRESHOLD_PX, guideAxisLength, layerGuideSnapCandidates, type GuideBounds, type GuideRect, type RectGuideSnap,
} from '@/lib/shell/guides';
import type { Guide, GuideOrientation } from '@/model/Guide';

/** A line a dragged guide can land on, and the stretch of it (`from`..`to`, document px) that belongs to its owner. */
export interface GuideSnapTarget {
  readonly position: number;
  readonly from: number;
  readonly to: number;
  readonly label: 'Canvas center' | 'Canvas edge' | 'Canvas third' | 'Layer center' | 'Layer edge';
  /** How far along the photo a middle or third lies, for the sign that says which one was caught. */
  readonly part?: GuidePart;
}

export type GuidePart = 'half' | 'first-third' | 'second-third';

/** The stretch of a guide to light up because something just snapped there. */
export interface GuideSnapMark {
  readonly orientation: GuideOrientation;
  readonly position: number;
  readonly from: number;
  readonly to: number;
  /** `performance.now()` when this line first caught; kept while the drag stays on it, so the mark fades once. */
  readonly since: number;
}

export const GUIDE_SNAP_FADE_STEPS = 8;
const GUIDE_SNAP_FADE_STEP_MS = 60;

/** The canvas comes first, so it wins a tie with a layer that fills it; the thirds come last, so they win none. */
export function guideSnapTargets(orientation: GuideOrientation, canvas: GuideBounds, layers: readonly GuideRect[]): GuideSnapTarget[] {
  const length = guideAxisLength(orientation, canvas);
  const boxes = [{ box: { x: 0, y: 0, w: canvas.width, h: canvas.height }, owner: 'Canvas' as const },
    ...layers.map((box) => ({ box, owner: 'Layer' as const }))];
  const targets = boxes.flatMap(({ box, owner }) => {
    const from = orientation === 'vertical' ? box.y : box.x;
    const to = from + (orientation === 'vertical' ? box.h : box.w);
    return layerGuideSnapCandidates(box, orientation)
      .filter(({ position }) => position >= 0 && position <= length)
      .map(({ edge, position }): GuideSnapTarget => ({
        position, from, to, label: edge === 'center' ? `${owner} center` : `${owner} edge`,
        ...(owner === 'Canvas' && edge === 'center' ? { part: 'half' as const } : {}),
      }));
  });
  // Whole pixels, the same rounding as a three-part guide layout, so both put a third in one place.
  const third = (part: GuidePart, position: number): GuideSnapTarget => ({
    position: Math.round(position), from: 0, to: orientation === 'vertical' ? canvas.height : canvas.width, label: 'Canvas third', part,
  });
  return [...targets, third('first-third', length / 3), third('second-third', length * 2 / 3)];
}

/** The clear stretch on each side of a line: from the nearest other guide, or the photo's edge, to the line. Null where there is none. */
export function guideGaps(
  line: { readonly id: string | null; readonly orientation: GuideOrientation; readonly position: number }, guides: readonly Guide[], canvas: GuideBounds,
): { readonly before: number | null; readonly after: number | null } {
  const stops = [0, guideAxisLength(line.orientation, canvas),
    ...guides.filter(({ id, orientation }) => id !== line.id && orientation === line.orientation).map(({ position }) => position)];
  const before = Math.max(...stops.filter((stop) => stop < line.position));
  const after = Math.min(...stops.filter((stop) => stop > line.position));
  return { before: Number.isFinite(before) ? line.position - before : null, after: Number.isFinite(after) ? after - line.position : null };
}

export function nearestGuideTarget(targets: readonly GuideSnapTarget[], position: number, zoom: number): GuideSnapTarget | null {
  let nearest: GuideSnapTarget | null = null;
  let nearestPx = DEFAULT_GUIDE_SNAP_THRESHOLD_PX;
  for (const target of targets) {
    const distancePx = Math.abs(target.position - position) * zoom;
    if (nearest ? distancePx < nearestPx - 1e-6 : distancePx <= nearestPx) {
      nearest = target;
      nearestPx = distancePx;
    }
  }
  return nearest;
}

type UntimedMark = Omit<GuideSnapMark, 'since'>;

/** Null when nothing is snapped. A line that was already caught keeps its start time. */
export function nextGuideSnapMarks(previous: readonly GuideSnapMark[] | null, marks: readonly UntimedMark[], now: number): readonly GuideSnapMark[] | null {
  if (marks.length === 0) return null;
  return marks.map((mark) => ({
    ...mark,
    since: previous?.find(({ orientation, position }) => orientation === mark.orientation && position === mark.position)?.since ?? now,
  }));
}

/** One mark per axis that snapped, along the side of the moved box that touches the guide. */
export function layerSnapMarks(snap: Pick<RectGuideSnap, 'horizontal' | 'vertical'>, box: GuideRect): UntimedMark[] {
  return [
    ...(snap.vertical ? [{ orientation: 'vertical' as const, position: snap.vertical.position, from: box.y, to: box.y + box.h }] : []),
    ...(snap.horizontal ? [{ orientation: 'horizontal' as const, position: snap.horizontal.position, from: box.x, to: box.x + box.w }] : []),
  ];
}

/** 0 (just snapped) to GUIDE_SNAP_FADE_STEPS (faded out). Reduced motion holds the mark still for as long as the snap lasts. */
export function guideSnapFadeStep(since: number, now: number, reducedMotion: boolean): number {
  return reducedMotion ? 0 : Math.min(GUIDE_SNAP_FADE_STEPS, Math.max(0, Math.floor((now - since) / GUIDE_SNAP_FADE_STEP_MS)));
}
