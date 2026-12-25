/**
 * One pointer step of a Free Transform drag: where the frame goes, what it lines up with and what the readout says.
 * Pure geometry, one path for a layer and for a set; `useCanvasInteraction` previews and commits what it answers.
 */
import { layerContentBounds, layerContentSourceBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { layerContentSize, layerWithContentCorners } from '@/lib/layer/layerContentGeometry';
import { mapBetweenFrames, mapPoint, mappedLayer } from '@/lib/layer/layerSetTransform';
import { guideSnapLines, heldSnapGaps, heldSnapLines, nearestPull, nearestSnapShift, type SnapAxis, type SnapGap, type SnapLine } from '@/lib/layer/layerSnapLines';
import { DEFAULT_GUIDE_SNAP_THRESHOLD_PX } from '@/lib/shell/guides';
import { frameShapesOf } from '@/lib/vector/rectCorners';
import type { Document as EditorDocument } from '@/model/Document';
import type { Guide } from '@/model/Guide';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { frameSizeText, moveDistanceText, rotationAngleText } from '@/ui/canvas/photoReadoutText';
import {
  cornersRotated, cornersScaledFromHandle, cornersTranslated, cornersWithMovedCorner, quadCentroid, snappedRotation,
  type LocalPoint, type TransformCorners,
} from '@/ui/canvas/geometry/rectTransform';

import { snapLinesPast } from './gestureGeometry';
import type { TransformInteraction } from './interactionTypes';

export interface TransformDragKeys {
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

/** What a drag can line up with, read once when it starts. */
export interface TransformSnapScene {
  readonly lines: readonly SnapLine[];
  readonly boxes: readonly ContentBox[];
}

export function transformSnapScene(document: EditorDocument, movingIds: readonly string[], guides: readonly Guide[]): TransformSnapScene {
  const { boxes, lines } = snapLinesPast(document, (id) => movingIds.includes(id));
  // Guides come first: someone put them there on purpose, so they win a tie.
  return { boxes, lines: [...guideSnapLines(guides), ...lines] };
}

export interface TransformStep {
  readonly corners: TransformCorners;
  readonly rotation: number;
  readonly marks: NonNullable<TransformInteraction['marks']>;
}

const SLACK = 1e-6;

function isUpright([a, b, c, d]: TransformCorners): boolean {
  return Math.abs(a.y - b.y) < SLACK && Math.abs(d.y - c.y) < SLACK && Math.abs(a.x - d.x) < SLACK && Math.abs(b.x - c.x) < SLACK
    && b.x > a.x && d.y > a.y;
}

function boundsOf(corners: TransformCorners): ContentBox {
  const xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** How far a quad turned, from its top edge, in (-pi, pi]: the edge crossing the -x axis must not read as a full turn. */
export function quadRotationDelta(start: TransformCorners, corners: TransformCorners): number {
  const delta = Math.atan2(corners[1].y - corners[0].y, corners[1].x - corners[0].x)
    - Math.atan2(start[1].y - start[0].y, start[1].x - start[0].x);
  return delta - Math.ceil((delta - Math.PI) / (2 * Math.PI)) * 2 * Math.PI;
}

/**
 * The layer with its artwork's corners carried from `start` to `next`. It keeps an offset, size and angle for every
 * move, turn and scale, and takes a perspective only when its sides really are no longer square: a stored perspective
 * would take away Heal, Crop Layer and Fit's resizing for what was only a resize. Null when it could not be drawn.
 */
export function layerCarriedTo(layer: Layer, start: TransformCorners, next: TransformCorners): Layer | null {
  const map = mapBetweenFrames(start, next);
  const last = map && mapPoint(map, start[2]);
  return map && last && Math.hypot(last.x - next[2].x, last.y - next[2].y) < SLACK ? mappedLayer(layer, map) : layerWithContentCorners(layer, next);
}

/** Shift keeps a move on the axis it has gone further along. */
function oneAxis({ x, y }: LocalPoint): LocalPoint {
  return Math.abs(x) >= Math.abs(y) ? { x, y: 0 } : { x: 0, y };
}

/** What lines up as the frame goes: the Text tool's frame is wider than its letters, and it is the letters a person sees land. */
const landingBox = (start: TransformCorners, layer: Layer | null) => (layer?.text ? layerContentBounds(layer) : boundsOf(start));

function moveStep(draft: TransformInteraction, raw: LocalPoint, shiftKey: boolean, layer: Layer | null, scene: TransformSnapScene | null, reach: number) {
  const start = draft.startCorners;
  const box = landingBox(start, layer);
  const free = shiftKey ? oneAxis(raw) : raw;
  const wholeEdge = !draft.set && isUpright(start);
  const settle = (axis: SnapAxis): number => {
    if (free[axis] === 0) return 0;
    const pull = scene && nearestPull({ ...box, x: box.x + free.x, y: box.y + free.y }, scene.lines, scene.boxes, axis, reach);
    // An upright layer lands on whole pixels, so it is never drawn soft; a set moves by whole pixels, whatever is in it.
    if (wholeEdge) return Math.round(box[axis] + free[axis] + (pull ?? 0)) - box[axis];
    return pull !== null && !draft.set ? free[axis] + pull : Math.round(free[axis] + (pull ?? 0));
  };
  const delta = { x: settle('x'), y: settle('y') };
  const landed = { ...box, x: box.x + delta.x, y: box.y + delta.y };
  const moved = ({ axis }: { readonly axis: SnapAxis }) => !shiftKey || free[axis] !== 0;
  const lines = scene ? heldSnapLines(landed, scene.lines).filter(moved) : [];
  return {
    corners: cornersTranslated(start, delta.x, delta.y), lines, gaps: scene ? heldSnapGaps(landed, scene.boxes).filter(moved) : [],
    text: moveDistanceText(delta, lines.filter((line) => line.canvasCenter).length === 2),
  };
}

/** A pull along the frame's own top, or across it, whichever it goes further: a turned layer has its sides elsewhere than the canvas. */
function alongFrame(start: TransformCorners, raw: LocalPoint): { readonly delta: LocalPoint; readonly alongTop: boolean } {
  // Read from top and bottom together, so a frame that already narrows upward still counts as straight.
  const x = start[1].x - start[0].x + start[2].x - start[3].x, y = start[1].y - start[0].y + start[2].y - start[3].y;
  const length = Math.hypot(x, y) || 1;
  const top = { x: Math.abs(x / length) < SLACK ? 0 : x / length, y: Math.abs(y / length) < SLACK ? 0 : y / length };
  const along = raw.x * top.x + raw.y * top.y, across = raw.y * top.x - raw.x * top.y;
  return Math.abs(along) >= Math.abs(across) ? { delta: { x: top.x * along, y: top.y * along }, alongTop: true }
    : { delta: { x: -top.y * across, y: top.x * across }, alongTop: false };
}

/** A corner pulled anywhere, or a side slid without turning: both bend or lean the layer. */
function distortStep(draft: TransformInteraction, raw: LocalPoint, { altKey, shiftKey }: TransformDragKeys, scene: TransformSnapScene | null, reach: number) {
  const start = draft.startCorners, index = draft.handleIndex;
  if (draft.mode === 'edge') {
    const from = start[index]!, to = start[(index + 1) % 4]!;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const along = length > 0 ? ((to.x - from.x) * raw.x + (to.y - from.y) * raw.y) / (length * length) : 0;
    const delta = shiftKey || draft.perspective ? { x: (to.x - from.x) * along, y: (to.y - from.y) * along } : raw;
    const slid = cornersWithMovedCorner(start, index, { x: from.x + delta.x, y: from.y + delta.y });
    return { corners: cornersWithMovedCorner(slid, (index + 1) % 4, { x: to.x + delta.x, y: to.y + delta.y }), lines: [] };
  }
  const both = draft.perspective || (altKey && shiftKey) ? alongFrame(start, raw) : null;
  const delta = both?.delta ?? (shiftKey ? oneAxis(raw) : raw);
  const at = { x: start[index]!.x + delta.x, y: start[index]!.y + delta.y, w: 0, h: 0 };
  // A line would pull a corner of a turned frame off its side.
  if (scene && !(both && delta.x !== 0 && delta.y !== 0)) {
    if (delta.x !== 0) at.x += nearestSnapShift(at, scene.lines, 'x', reach) ?? 0;
    if (delta.y !== 0) at.y += nearestSnapShift(at, scene.lines, 'y', reach) ?? 0;
  }
  const corners = cornersWithMovedCorner(start, index, at), lines = scene ? heldSnapLines(at, scene.lines) : [];
  if (!both) return { corners, lines };
  // Photoshop's Perspective: the corner at the other end of that side goes the opposite way, so leaning walls stand up in one drag.
  const partner = both.alongTop ? [1, 0, 3, 2][index]! : 3 - index, other = start[partner]!;
  return { corners: cornersWithMovedCorner(corners, partner, { x: other.x + start[index]!.x - at.x, y: other.y + start[index]!.y - at.y }), lines };
}

function scaleStep(draft: TransformInteraction, raw: LocalPoint, keys: TransformDragKeys, layer: Layer | null, scene: TransformSnapScene | null, reach: number) {
  const start = draft.startCorners, index = draft.handleIndex;
  const mode = draft.mode === 'edge' ? 'edge' : 'corner';
  const locked = Boolean(draft.lockAspect) !== keys.shiftKey;
  const scaled = (delta: LocalPoint) => cornersScaledFromHandle(start, mode, index, delta.x, delta.y, locked, keys.altKey);
  const free = scaled(raw);
  if (!isUpright(start)) return { corners: free, lines: [] };

  const box = boundsOf(start), shown = landingBox(start, layer);
  // Which sides the handle carries: -1 is the left or top one, 0 neither.
  const side = {
    x: mode === 'corner' ? (index === 0 || index === 3 ? -1 : 1) : index === 1 ? 1 : index === 3 ? -1 : 0,
    y: mode === 'corner' ? (index < 2 ? -1 : 1) : index === 2 ? 1 : index === 0 ? -1 : 0,
  };
  const size = { x: box.w, y: box.h };
  // Where along the frame, 0 to 1, stand the edge that lands, the handle, and the point the drag sizes from.
  const share = (axis: SnapAxis) => {
    const handle = side[axis] < 0 ? 0 : 1, still = keys.altKey ? 0.5 : 1 - handle;
    const edge = (shown[axis] + handle * (axis === 'x' ? shown.w : shown.h) - box[axis]) / size[axis];
    // How far the letters go for each step of the hand. Where they hardly follow it, the frame's own side lands.
    const follows = (edge - still) / (handle - still);
    return follows > 0.1 ? { handle, still, lands: edge, follows } : { handle, still, lands: handle, follows: 1 };
  };
  const edgeOf = (corners: TransformCorners, axis: SnapAxis) => {
    const at = boundsOf(corners);
    return at[axis] + share(axis).lands * (axis === 'x' ? at.w : at.h);
  };
  const landedOn = (corners: TransformCorners, axis: SnapAxis, position: number): LocalPoint => {
    const { handle, lands, still } = share(axis);
    const from = box[axis] + still * size[axis];
    const travel = (position - from) * (handle - still) / (lands - still) - (handle - still) * size[axis];
    if (mode === 'edge' || !locked) return { ...raw, [axis]: travel };
    // Proportions are kept, so the side that lands on the line says how far the other one goes.
    const grown = travel * side[axis] / size[axis];
    return { x: grown * size.x * side.x, y: grown * size.y * side.y };
  };
  const pullOf = (corners: TransformCorners, axis: SnapAxis) => {
    if (!scene || side[axis] === 0) return null;
    const at = boundsOf(corners);
    const line = axis === 'x' ? { ...at, x: edgeOf(corners, 'x'), w: 0 } : { ...at, y: edgeOf(corners, 'y'), h: 0 };
    // A few words in a wide frame go slower than the hand: caught from nearer, they hold it no longer than twice the usual way.
    return nearestSnapShift(line, scene.lines, axis, reach * Math.min(1, 2 * share(axis).follows));
  };

  let corners = free;
  if (scene) {
    const pulls = (['x', 'y'] as const).map((axis) => ({ axis, pull: pullOf(free, axis) })).filter(({ pull }) => pull !== null)
      .sort((a, b) => Math.abs(a.pull!) - Math.abs(b.pull!));
    if (mode === 'corner' && locked) {
      const nearest = pulls[0];
      if (nearest) corners = scaled(landedOn(free, nearest.axis, edgeOf(free, nearest.axis) + nearest.pull!));
    } else {
      corners = scaled(pulls.reduce((delta, { axis, pull }) => ({ ...delta, [axis]: landedOn(free, axis, edgeOf(free, axis) + pull!)[axis] }), raw));
    }
  }
  // Words and shapes are drawn again at their new size, so only pixels need whole-pixel sides to stay crisp, and frames
  // for their line. A frame's side that nobody pulls stays where it was drawn.
  const frame = Boolean(layer?.vector && frameShapesOf(layer.vector));
  if (layer && !layer.text && (!layer.vector || frame)) {
    const at = boundsOf(corners);
    const whole = (now: number, was: number) => (frame && Math.abs(now - was) < SLACK ? was : Math.round(now));
    const x0 = whole(at.x, box.x), y0 = whole(at.y, box.y);
    const x1 = Math.max(x0 + 1, whole(at.x + at.w, box.x + box.w)), y1 = Math.max(y0 + 1, whole(at.y + at.h, box.y + box.h));
    corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  }
  const at = boundsOf(corners);
  // Only the sides being dragged: the ones that stayed put were lined up before and say nothing new.
  const lines = scene ? [
    ...(side.x === 0 ? [] : heldSnapLines({ ...at, x: edgeOf(corners, 'x'), w: 0 }, scene.lines).filter(({ axis }) => axis === 'x')),
    ...(side.y === 0 ? [] : heldSnapLines({ ...at, y: edgeOf(corners, 'y'), h: 0 }, scene.lines).filter(({ axis }) => axis === 'y')),
  ] : [];
  return { corners, lines };
}

/** "960 × 640 px · 60%": the percentage only while both sides share one, against the layer's own pixels as the W and H fields count them. */
function sizeText(draft: TransformInteraction, corners: TransformCorners, layer: Layer | null): string {
  const side = (at: TransformCorners, from: number, to: number) => Math.hypot(at[to]!.x - at[from]!.x, at[to]!.y - at[from]!.y);
  const w = side(corners, 0, 1), h = side(corners, 0, 3);
  if (!layer || draft.distort) return frameSizeText(w, h);
  const source = layerContentSourceBox(layer) ?? layerSourceSize(layer);
  const before = layerContentSize(layer);
  const x = before.w * w / side(draft.startCorners, 0, 1) / source.w, y = before.h * h / side(draft.startCorners, 0, 3) / source.h;
  return frameSizeText(w, h, Math.abs(x - y) * Math.min(source.w, source.h) <= 1 ? x : undefined);
}

/** `layer` is the one being transformed, or null for a set. `scene` is null while snapping is off. */
export function transformStep(
  draft: TransformInteraction, point: LocalPoint, keys: TransformDragKeys, layer: Layer | null, scene: TransformSnapScene | null, zoom: number,
): TransformStep {
  const start = draft.startCorners;
  const raw = { x: point.x - draft.start.x, y: point.y - draft.start.y };
  const reach = DEFAULT_GUIDE_SNAP_THRESHOLD_PX / Math.max(zoom, 0.001);
  // Ctrl or Command lets go of every line, whatever the drag; Option does so too for a move, as it does for the Move tool.
  const holds = keys.ctrlKey || keys.metaKey || (draft.mode === 'quad-move' && keys.altKey) ? null : scene;

  if (draft.mode === 'rotate') {
    const pivot = keys.altKey ? start[(draft.handleIndex + 2) % 4]! : quadCentroid(start);
    const turned = Math.atan2(point.y - pivot.y, point.x - pivot.x) - Math.atan2(draft.start.y - pivot.y, draft.start.x - pivot.x);
    // Shift steps the angle the layer ends at, not the distance turned, so a layer at 7° reaches 15° and 0°.
    const angle = snappedRotation(draft.startRotation + turned, keys.shiftKey) - draft.startRotation;
    const corners = cornersRotated(start, pivot, angle);
    const rotation = draft.startRotation + quadRotationDelta(start, corners);
    return { corners, rotation, marks: { lines: [], gaps: [], text: rotationAngleText(rotation) } };
  }
  if (draft.mode === 'quad-move') {
    const { corners, ...marks } = moveStep(draft, raw, keys.shiftKey, layer, holds, reach);
    return { corners, rotation: draft.rotation, marks };
  }
  const { corners, lines } = draft.distort
    ? distortStep(draft, raw, keys, holds, reach)
    : scaleStep(draft, raw, keys, layer, holds, reach);
  return { corners, rotation: draft.rotation, marks: { lines, gaps: [] as SnapGap[], text: sizeText(draft, corners, layer) } };
}
