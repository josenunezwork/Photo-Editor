import { CANVAS_ANCHOR_FACTORS, openSides, type FrameSides, type FrameSize } from '@/lib/document/canvasFrame';
import type { CanvasAnchor } from '@/model/EditorValueTypes';

/** The pure half of dragging the canvas edges on the photo. */

/** Which way an edge faces: -1 left or top, 1 right or bottom, 0 when the drag leaves that axis alone. */
export interface EdgeGrip { readonly x: -1 | 0 | 1; readonly y: -1 | 0 | 1 }

export interface EdgeDragStart {
  readonly anchor: CanvasAnchor;
  readonly photo: FrameSize;
  readonly size: FrameSize;
}

export interface EdgeDragRules {
  /** Every open side takes the same margin. */
  readonly equalMargins: boolean;
  /** The canvas keeps the proportions it had at the press. */
  readonly keepShape: boolean;
  /** The canvas never gets smaller than the photo. */
  readonly growOnly: boolean;
  readonly maxPx: number;
  /** An edge this close to the photo's own edge, in photo pixels, lands on it. */
  readonly snap: number;
}

const between = (value: number, least: number, most: number) => Math.min(Math.max(least, most), Math.max(least, value));

/**
 * Whether an edge can be dragged. The canvas is stored as a size and an anchor, so two sides of one axis change by the
 * same amount or one of them not at all: a side the anchor holds is free only until its opposite side has moved.
 */
export function edgeCanMove(axis: 'x' | 'y', way: -1 | 1, anchor: CanvasAnchor, changes: FrameSides): boolean {
  const factor = CANVAS_ANCHOR_FACTORS[anchor][axis];
  if (factor === 0.5 || factor === (way === 1 ? 0 : 1)) return true;
  return (axis === 'x' ? (way === 1 ? changes.left : changes.right) : (way === 1 ? changes.top : changes.bottom)) === 0;
}

/** The anchor that lets the grabbed edge move: a centered axis stays centered, any other holds the opposite side. */
export function anchorForGrip(anchor: CanvasAnchor, grip: EdgeGrip): CanvasAnchor {
  const factor = CANVAS_ANCHOR_FACTORS[anchor];
  const hold = (now: number, way: -1 | 0 | 1) => (way === 0 || now === 0.5 ? now : way === 1 ? 0 : 1);
  const x = hold(factor.x, grip.x);
  const y = hold(factor.y, grip.y);
  const names = Object.keys(CANVAS_ANCHOR_FACTORS) as CanvasAnchor[];
  return names.find((name) => CANVAS_ANCHOR_FACTORS[name].x === x && CANVAS_ANCHOR_FACTORS[name].y === y) ?? anchor;
}

/** The canvas once the grabbed edge has been pulled `outward` photo pixels from where it was pressed. */
export function dragCanvasEdge(
  start: EdgeDragStart, grip: EdgeGrip, outward: { readonly x: number; readonly y: number }, rules: EdgeDragRules,
): { anchor: CanvasAnchor; size: FrameSize } {
  const { photo, size } = start;
  const anchor = anchorForGrip(start.anchor, grip);
  const factor = CANVAS_ANCHOR_FACTORS[anchor];
  const open = { height: openSides(factor.y), width: openSides(factor.x) };
  /** How far the edge stands past the photo's own, caught when it is nearly there. */
  const margin = (axis: keyof FrameSize, by: number) => {
    const reached = (size[axis] - photo[axis]) / open[axis] + by;
    return Math.abs(reached) <= rules.snap ? 0 : reached;
  };
  const least = (axis: keyof FrameSize) => (rules.growOnly ? photo[axis] : 1);
  const withMargin = (axis: keyof FrameSize, by: number) =>
    between(photo[axis] + Math.round(margin(axis, by)) * open[axis], least(axis), rules.maxPx);

  if (rules.equalMargins) {
    const reached = [...(grip.x ? [margin('width', outward.x)] : []), ...(grip.y ? [margin('height', outward.y)] : [])];
    const room = Math.min(...(['width', 'height'] as const).map((axis) => Math.floor((rules.maxPx - photo[axis]) / open[axis])));
    const even = between(Math.round(Math.max(...reached)), 0, Math.max(0, room));
    return { anchor, size: { height: photo.height + even * open.height, width: photo.width + even * open.width } };
  }

  const next = {
    height: grip.y ? withMargin('height', outward.y) : size.height,
    width: grip.x ? withMargin('width', outward.x) : size.width,
  };
  if (!rules.keepShape) return { anchor, size: next };
  const across = next.width / size.width;
  const down = next.height / size.height;
  // A corner follows whichever side was pulled further, so the hand never drags a corner that stands still.
  const scale = !grip.y ? across : !grip.x ? down : Math.abs(Math.log(across)) >= Math.abs(Math.log(down)) ? across : down;
  const fits = between(scale,
    Math.max(least('width') / size.width, least('height') / size.height), Math.min(rules.maxPx / size.width, rules.maxPx / size.height));
  return { anchor, size: { height: Math.round(size.height * fits), width: Math.round(size.width * fits) } };
}

export interface ScreenFrame { readonly height: number; readonly left: number; readonly top: number; readonly width: number }

/** How near the pointer has to be, in screen pixels: a whole edge can be grabbed, not only its grip. */
const EDGE_REACH = 9;
const CORNER_REACH = 15;

/** The edge or corner under a point, or null. An edge that cannot move is not offered. */
export function gripUnder(point: { readonly x: number; readonly y: number }, frame: ScreenFrame, canMove: (grip: EdgeGrip) => boolean): EdgeGrip | null {
  const near = (at: number, from: number, length: number, reach: number): -1 | 0 | 1 => {
    const first = Math.abs(at - from);
    const last = Math.abs(at - from - length);
    return Math.min(first, last) > reach ? 0 : last <= first ? 1 : -1;
  };
  const corner: EdgeGrip = { x: near(point.x, frame.left, frame.width, CORNER_REACH), y: near(point.y, frame.top, frame.height, CORNER_REACH) };
  if (corner.x && corner.y && canMove(corner)) return corner;
  const alongX = point.x >= frame.left - EDGE_REACH && point.x <= frame.left + frame.width + EDGE_REACH;
  const alongY = point.y >= frame.top - EDGE_REACH && point.y <= frame.top + frame.height + EDGE_REACH;
  const across: EdgeGrip = { x: alongY ? near(point.x, frame.left, frame.width, EDGE_REACH) : 0, y: 0 };
  if (across.x && canMove(across)) return across;
  const down: EdgeGrip = { x: 0, y: alongX ? near(point.y, frame.top, frame.height, EDGE_REACH) : 0 };
  return down.y && canMove(down) ? down : null;
}
