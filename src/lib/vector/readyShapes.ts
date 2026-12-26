import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { VectorAnchor, VectorContent, VectorPath, VectorShape, VectorSubpath } from '@/model/VectorContent';
import { READY_SHAPE_KEYS, READY_SHAPE_NAMES, type ReadyShapeGroup, type ReadyShapeKey } from '@/lib/vector/readyShapeNames';
import { closedPolygon, ellipseSubpath, holeIn, KAPPA, roundedPolygon, starRingPoints } from '@/lib/vector/shapeOutlines';
import { parseSvgPathData } from '@/lib/vector/svgPathData';

export interface ReadyShapeKnob {
  readonly label: string;
  readonly tooltip: string;
  readonly min: number;
  readonly max: number;
  readonly start: number;
  readonly unit?: '%';
}

/** One small handle on the photo for a knob, expressed in the shape's own box (`width` by 100). */
interface HandleSpec {
  readonly knobIndex: number;
  readonly at: (values: readonly number[]) => Point;
  readonly valueAt: (point: Point, values: readonly number[]) => number;
}

export interface ReadyShape {
  /** Stable id, kept with a drawn shape (`VectorShape.ready`) beside its ordinary vector path. */
  readonly key: ReadyShapeKey;
  readonly name: string;
  readonly group: ReadyShapeGroup;
  /** Width over height of the drawing: a plain drag keeps it, Shift frees it. */
  readonly aspect: number;
  /** The outline in its own box (`aspect * 100` wide, 100 high), y down, at the knobs' starting values. */
  readonly outline: readonly VectorSubpath[];
  /** What makes the shape itself: a star's points and depth, a bubble's tail, an arrow's head and bend, its corners. */
  readonly knobs: readonly ReadyShapeKnob[];
  readonly outlineFor: (values: readonly number[]) => readonly VectorSubpath[];
  readonly handles: readonly HandleSpec[];
}

/** One of a drawn shape's own handles, where it stands on the photo. */
export interface ReadyShapeGrip {
  readonly ref: { readonly shapeIndex: number; readonly subpathIndex: -1; readonly anchorIndex: number };
  readonly documentPoint: Point;
  readonly label: string;
}

type Box = { x: number; y: number; w: number; h: number };

const knob = (label: string, tooltip: string, min: number, max: number, start: number, unit?: '%'): ReadyShapeKnob => (
  unit ? { label, tooltip, min, max, start, unit } : { label, tooltip, min, max, start }
);
const POINTS = (start: number, min: number, max: number, of: string) => knob('Points', `How many points the ${of} has.`, min, max, start);
const DEPTH = (start: number, of: string, max = 80) => knob('Depth', `How deep the cuts between the ${of}'s points go.`, 10, max, start, '%');
const CORNERS = (start: number, max = 12) => knob('Corners', 'How round the corners are.', 0, max, start);
const HEAD = (start: number, min: number, max: number, unit?: '%') => knob('Head', 'How long the head is.', min, max, start, unit);
/** Not "Width": the outline's width stands in the same row. */
const SHAFT = (start: number, min: number, max: number, unit?: '%') => knob('Shaft', 'How thick the arrow is behind its head.', min, max, start, unit);
const BEND = (start: number, min: number, max: number, unit?: '%') => knob('Bend', 'How round the turn is.', min, max, start, unit);
const TAIL = (start: number) => knob('Tail', 'Where the tail points, from left to right.', 0, 100, start, '%');

const TAU = Math.PI * 2;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const svg = (d: string): VectorSubpath[] => parseSvgPathData(d) ?? [];
const rectPoints = (x0: number, y0: number, x1: number, y1: number): Point[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

/** Scales `points` evenly into `width` by 100 and returns the fitted points, centre and scale factor. */
function fitted(points: readonly Point[], width: number): { points: Point[]; center: Point; scale: number } {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) {
    left = Math.min(left, p.x); top = Math.min(top, p.y); right = Math.max(right, p.x); bottom = Math.max(bottom, p.y);
  }
  const w = right - left, h = bottom - top;
  const scale = Math.min(width / w, 100 / h);
  const ox = (width - w * scale) / 2 - left * scale;
  const oy = (100 - h * scale) / 2 - top * scale;
  return {
    points: points.map((p) => ({ x: ox + p.x * scale, y: oy + p.y * scale })),
    center: { x: ox, y: oy },
    scale,
  };
}

const starFitted = (count: number, depth: number, width: number, xStretch = 1) => {
  const raw = starRingPoints({ x: 0, y: 0 }, count, 50, 50 * (1 - depth / 100));
  return fitted(xStretch === 1 ? raw : raw.map(({ x, y }) => ({ x: x * xStretch, y })), width);
};

/** Handles on a star, burst or shout: inner valley for depth, first clockwise arm for points, top tip for corners. */
function starHandles(width: number, opts: { pointsIndex?: number; fixedPoints?: number; depthIndex: number; cornersIndex?: number; xStretch?: number }): HandleSpec[] {
  const { pointsIndex, fixedPoints = 6, depthIndex, cornersIndex, xStretch = 1 } = opts;
  const geom = (v: readonly number[]) => starFitted(pointsIndex !== undefined ? v[pointsIndex]! : fixedPoints, v[depthIndex]!, width, xStretch);
  const out: HandleSpec[] = [{
    knobIndex: depthIndex,
    at: (v) => geom(v).points[1]!,
    valueAt: (p, v) => {
      const { center, scale } = geom(v);
      const dist = Math.hypot((p.x - center.x) / xStretch, p.y - center.y);
      return Math.round((1 - dist / (50 * scale)) * 100);
    },
  }];
  if (pointsIndex !== undefined) {
    out.push({
      knobIndex: pointsIndex,
      at: (v) => geom(v).points[2]!,
      valueAt: (p, v) => {
        const { center } = geom(v);
        let angle = Math.atan2(p.y - center.y, (p.x - center.x) / xStretch) + Math.PI / 2;
        if (angle <= 0) angle += TAU;
        // Dragging slightly past straight up counterclockwise asks for more points, not fewer.
        return angle > Math.PI * 1.5 ? 99 : Math.round(TAU / angle);
      },
    });
  }
  if (cornersIndex !== undefined) {
    out.push({
      knobIndex: cornersIndex,
      at: (v) => { const tip = geom(v).points[0]!; return { x: tip.x, y: tip.y + Math.max(8, v[cornersIndex]! * 1.8) }; },
      valueAt: (p, v) => Math.round((p.y - geom(v).points[0]!.y) / 1.8),
    });
  }
  return out;
}

/** A corner-roundness handle inset along `(ix, iy)` from `(cx, cy)`. */
function cornerHandle(knobIndex: number, cx: number, cy: number, ix: number, iy: number, step = 1, floor = 8): HandleSpec {
  const norm = ix * ix + iy * iy;
  return {
    knobIndex,
    at: (v) => { const inset = Math.max(floor, v[knobIndex]! * step); return { x: cx + ix * inset, y: cy + iy * inset }; },
    valueAt: (p) => Math.round(((p.x - cx) * ix + (p.y - cy) * iy) / (norm * step)),
  };
}

/** A sun: a round middle and gently rounded rays clear of it. */
function sun(): VectorSubpath[] {
  const at = (angle: number, reach: number) => ({ x: 50 + Math.cos(angle) * reach, y: 50 + Math.sin(angle) * reach });
  const rays = Array.from({ length: 8 }, (_, index) => {
    const a = (index * TAU) / 8 - Math.PI / 2;
    return roundedPolygon([at(a - 0.16, 35), at(a, 50), at(a + 0.16, 35)], 2.2);
  });
  return [ellipseSubpath(50, 50, 25, 25), ...rays];
}

/** A rounded box whose tail runs from the bottom edge to `tail` percent across; its base follows the tip evenly. */
function speechBubble([tail = 18, round = 12]: readonly number[]): VectorSubpath[] {
  const r = Math.min(round, 36), share = tail / 100, tip = 4 + share * 112;
  const base = 4 + r + share * (114 - 2 * r - 26);
  if (r <= 0) return svg(`M2 2H118V74H${base + 22}L${tip} 98 ${base} 74H2Z`);
  return svg(`M${2 + r} 2H${118 - r}A${r} ${r} 0 0 1 118 ${2 + r}V${74 - r}A${r} ${r} 0 0 1 ${118 - r} 74H${base + 22}L${tip} 98 ${base} 74`
    + `H${2 + r}A${r} ${r} 0 0 1 2 ${74 - r}V${2 + r}A${r} ${r} 0 0 1 ${2 + r} 2Z`);
}

/** An oval whose tail leaves its underside above the point it reaches, `tail` percent across. */
function roundBubble([tail = 12]: readonly number[]): VectorSubpath[] {
  const tip = 4 + (tail / 100) * 112;
  const middle = Math.acos(clamp(((tip - 60) / 58) * 0.7, -0.8, 0.8));
  const at = (angle: number) => `${(60 + Math.cos(angle) * 58).toFixed(2)} ${(39 + Math.sin(angle) * 37).toFixed(2)}`;
  return svg(`M${at(middle + 0.2)}A58 37 0 1 1 ${at(middle - 0.2)}L${tip.toFixed(2)} 98Z`);
}

const TAIL_HANDLE: HandleSpec = {
  knobIndex: 0,
  at: ([tail = 18]) => ({ x: 4 + (tail / 100) * 112, y: 98 }),
  valueAt: (p) => Math.round(((p.x - 4) / 112) * 100),
};

/** A block arrow 140 long: `head` percent of it is the head, `shaft` percent of its height the shaft. */
function blockArrow([head = 38, shaft = 32, round = 2]: readonly number[]): VectorSubpath[] {
  const neck = 140 - (head / 100) * 140, top = 50 - shaft / 2, bottom = 50 + shaft / 2;
  return [roundedPolygon([{ x: 2, y: top }, { x: neck, y: top }, { x: neck, y: 4 }, { x: 138, y: 50 }, { x: neck, y: 96 }, { x: neck, y: bottom }, { x: 2, y: bottom }], round)];
}

function twoWayArrow([head = 44, shaft = 32, round = 2]: readonly number[]): VectorSubpath[] {
  const top = 50 - shaft / 2, bottom = 50 + shaft / 2, left = 2 + head, right = 148 - head;
  return [roundedPolygon([{ x: 2, y: 50 }, { x: left, y: 2 }, { x: left, y: top }, { x: right, y: top }, { x: right, y: 2 }, { x: 148, y: 50 },
    { x: right, y: 98 }, { x: right, y: bottom }, { x: left, y: bottom }, { x: left, y: 98 }], round)];
}

function bentMetrics([head = 34, width = 24, bend = 30]: readonly number[]) {
  const wing = Math.round(10 + width * 0.5), half = width / 2 + wing, middle = 2 + half;
  const top = middle - width / 2, bottom = middle + width / 2, neck = 96 - head;
  const outer = Math.min(bend, neck - 8, 98 - top);
  const inner = Math.max(0, Math.min(outer - width, neck - (8 + width), 98 - bottom));
  return { half, middle, top, bottom, neck, outer, inner, width };
}

/** Up from the bottom, round a corner and on to the right: `head`, `width` and `bend` radius. */
function bentArrow(values: readonly number[]): VectorSubpath[] {
  const { half, middle, top, bottom, neck, outer, inner, width } = bentMetrics(values);
  const k = 1 - KAPPA;
  const innerTurn = inner > 0
    ? `H${8 + width + inner}C${8 + width + inner * k} ${bottom} ${8 + width} ${bottom + inner * k} ${8 + width} ${bottom + inner}`
    : `H${8 + width}`;
  return svg(`M8 98V${top + outer}C8 ${top + outer * k} ${8 + outer * k} ${top} ${8 + outer} ${top}H${neck}V2L96 ${middle} ${neck} ${middle + half}V${bottom}${innerTurn}V98Z`);
}

function curvedMetrics([head = 36, width = 26, bend = 40]: readonly number[]) {
  const wing = Math.round(10 + width * 0.5), half = width / 2 + wing, middle = 2 + half;
  const top = middle - width / 2, bottom = middle + width / 2, neck = 118 - head, pull = bend / 100;
  return { half, middle, top, bottom, neck, pull, width };
}

/** A sweep up from the bottom left into a head on the right: `head`, `width` and `bend` pull. */
function curvedArrow(values: readonly number[]): VectorSubpath[] {
  const { half, middle, top, bottom, neck, pull, width } = curvedMetrics(values);
  return svg(`M4 98C4 ${top + (98 - top) * pull} ${4 + (neck - 4) * pull} ${top} ${neck} ${top}V2L118 ${middle} ${neck} ${middle + half}V${bottom}`
    + `C${4 + width + (neck - 4 - width) * pull} ${bottom} ${4 + width} ${bottom + (98 - bottom) * pull} ${4 + width} 98Z`);
}

/** A ring open at the upper right; its head curves clockwise into the opening along the ring's arc. */
function circleArrow(): VectorSubpath[] {
  const outer = 42, inner = 26, middle = (outer + inner) / 2, from = 12, to = 272;
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const at = (degrees: number, reach: number) => `${(50 + Math.cos(rad(degrees)) * reach).toFixed(2)} ${(50 + Math.sin(rad(degrees)) * reach).toFixed(2)}`;
  const tip = at(to + 36, middle);
  return svg(`M${at(from, outer)}A${outer} ${outer} 0 1 1 ${at(to, outer)}L${at(to, outer + 8)} ${tip} ${at(to, inner - 8)} ${at(to, inner)}`
    + `A${inner} ${inner} 0 1 0 ${at(from, inner)}Z`);
}

function archFrame([round = 0]: readonly number[]): VectorSubpath[] {
  const r = Math.min(round, 20);
  if (r <= 0) return svg('M2 98V40A38 38 0 0 1 78 40V98Z');
  return svg(`M${2 + r} 98A${r} ${r} 0 0 1 2 ${98 - r}V40A38 38 0 0 1 78 40V${98 - r}A${r} ${r} 0 0 1 ${78 - r} 98Z`);
}

function ticketFrame([round = 8]: readonly number[]): VectorSubpath[] {
  const r = Math.min(round, 16);
  if (r <= 0) return svg('M2 2H178V36A14 14 0 0 0 178 64V98H2V64A14 14 0 0 0 2 36Z');
  return svg(`M${2 + r} 2H${178 - r}A${r} ${r} 0 0 1 178 ${2 + r}V36A14 14 0 0 0 178 64V${98 - r}A${r} ${r} 0 0 1 ${178 - r} 98`
    + `H${2 + r}A${r} ${r} 0 0 1 2 ${98 - r}V64A14 14 0 0 0 2 36V${2 + r}A${r} ${r} 0 0 1 ${2 + r} 2Z`);
}

/** Round lobes that meet in clean points, as on a wax seal. Each is a piece of a circle, equally round at any count. */
function rosette([lobes = 14]: readonly number[]): VectorSubpath[] {
  const half = Math.PI / lobes, height = 0.8, valley = 50 / (Math.cos(half) + height * Math.sin(half));
  const r = (valley * Math.sin(half) * (1 + height * height)) / (2 * height);
  const at = (index: number) => `${50 + Math.sin(half * (2 * index - 1)) * valley} ${50 - Math.cos(half * (2 * index - 1)) * valley}`;
  return svg(`M${at(0)}${Array.from({ length: lobes }, (_, index) => `A${r} ${r} 0 0 1 ${at((index + 1) % lobes)}`).join('')}Z`);
}

/** A strip with closed sprocket holes along its top and bottom. */
function film(): VectorSubpath[] {
  const outer = roundedPolygon(rectPoints(0, 0, 140, 100), 3), step = 140 / 8;
  const holes = Array.from({ length: 16 }, (_, index) => {
    const x = (index % 8) * step + step * 0.28, y = index < 8 ? 5 : 87;
    return holeIn(outer, roundedPolygon(rectPoints(x, y, x + step * 0.44, y + 8), 1.5));
  });
  return [outer, ...holes];
}

/** A postage stamp with even semicircular bites on all four sides and softly rounded uniform corner teeth. */
function stamp(): VectorSubpath[] {
  const r = 3.5, k = r * KAPPA, corner = 1.4, ck = corner * (1 - KAPPA), anchors: VectorAnchor[] = [];
  const sides = [[{ x: 0, y: 0 }, { x: 75, y: 0 }, 6], [{ x: 75, y: 0 }, { x: 75, y: 100 }, 8], [{ x: 75, y: 100 }, { x: 0, y: 100 }, 6], [{ x: 0, y: 100 }, { x: 0, y: 0 }, 8]] as const;
  for (const [from, to, bites] of sides) {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const ux = (to.x - from.x) / length, uy = (to.y - from.y) / length, ix = -uy, iy = ux;
    const along = (distance: number, deep = 0) => ({ x: from.x + ux * distance + ix * deep, y: from.y + uy * distance + iy * deep });
    anchors.push({ ...along(corner), hIn: along(ck) });
    const step = length / bites;
    for (let bite = 0; bite < bites; bite += 1) {
      const middle = (bite + 0.5) * step;
      anchors.push(
        { ...along(middle - r), hOut: along(middle - r, k) },
        { ...along(middle, r), hIn: along(middle - k, r), hOut: along(middle + k, r) },
        { ...along(middle + r), hIn: along(middle + r, k) },
      );
    }
    anchors.push({ ...along(length - corner), hOut: along(length - ck) });
  }
  return [{ closed: true, anchors }];
}

/** Each drawing is SVG path data, or made from its knobs, on a box 100 high; one hand, round where the thing is round. */
type Drawing = string | ((values: readonly number[]) => VectorSubpath[]);
const DRAWN: Readonly<Record<ReadyShapeKey, readonly [width: number, outline: Drawing, knobs?: readonly ReadyShapeKnob[], handles?: readonly HandleSpec[]]>> = {
  heart: [108, 'M54 98C24 76 4 58 4 34 4 16 17 4 32 4 42 4 50 10 54 19 58 10 66 4 76 4 91 4 104 16 104 34 104 58 84 76 54 98Z'],
  star: [105, ([points = 5, depth = 62, round = 2]) => [roundedPolygon(starFitted(points, depth, 105).points, round)],
    [POINTS(5, 3, 12, 'star'), DEPTH(62, 'star'), CORNERS(2)],
    starHandles(105, { pointsIndex: 0, depthIndex: 1, cornersIndex: 2 })],
  sparkle: [100, 'M50 0C53 31 69 47 100 50 69 53 53 69 50 100 47 69 31 53 0 50 31 47 47 31 50 0Z'],
  'star-six': [87, ([depth = 42, round = 2]) => [roundedPolygon(starFitted(6, depth, 87).points, round)],
    [DEPTH(42, 'star'), CORNERS(2)],
    starHandles(87, { fixedPoints: 6, depthIndex: 0, cornersIndex: 1 })],
  speech: [120, speechBubble, [TAIL(18), CORNERS(12, 36)], [TAIL_HANDLE, cornerHandle(1, 2, 2, 1, 1)]],
  'speech-round': [120, roundBubble, [TAIL(12)], [TAIL_HANDLE]],
  thought: [120, () => [
    ...svg('M34 65A14 14 0 0 1 16 48A16 15 0 0 1 28 22A18 16 0 0 1 58 12A20 17 0 0 1 92 22A16 15 0 0 1 104 48A15 14 0 0 1 82 66A15 13 0 0 1 56 68A14 12 0 0 1 34 65Z'),
    ellipseSubpath(24, 80, 7, 7),
    ellipseSubpath(10, 93, 4.2, 4.2),
  ]],
  shout: [120, ([points = 12, depth = 26]) => [closedPolygon(starFitted(points, depth, 120, 1.2).points)],
    [POINTS(12, 6, 24, 'bubble'), DEPTH(26, 'bubble', 60)],
    starHandles(120, { pointsIndex: 0, depthIndex: 1, xStretch: 1.2 })],
  arrow: [140, blockArrow, [HEAD(38, 15, 70, '%'), SHAFT(32, 10, 70, '%'), CORNERS(2)], [
    { knobIndex: 0, at: ([head = 38]) => ({ x: 140 - (head / 100) * 140, y: 10 }), valueAt: (p) => Math.round(((140 - p.x) / 140) * 100) },
    { knobIndex: 1, at: ([head = 38, shaft = 32]) => ({ x: Math.max(14, (140 - (head / 100) * 140) / 2), y: 50 - shaft / 2 }), valueAt: (p) => Math.round(2 * (50 - p.y)) },
    { knobIndex: 2, at: ([, shaft = 32, round = 2]) => { const d = Math.max(6, round * 1.2); return { x: 2 + d, y: 50 + shaft / 2 - d }; },
      valueAt: (p, [, shaft = 32]) => Math.round(((p.x - 2) + (50 + shaft / 2 - p.y)) / 2.4) },
  ]],
  'arrow-bent': [100, bentArrow, [HEAD(34, 20, 50), SHAFT(24, 10, 36), BEND(30, 4, 36)], [
    { knobIndex: 0, at: (v) => ({ x: bentMetrics(v).neck, y: 10 }), valueAt: (p) => Math.round(96 - p.x) },
    { knobIndex: 1, at: (v) => ({ x: 8 + bentMetrics(v).width, y: 86 }), valueAt: (p) => Math.round(p.x - 8) },
    { knobIndex: 2, at: (v) => { const m = bentMetrics(v); return { x: 8 + m.outer * 0.55, y: m.top + m.outer * 0.55 }; },
      valueAt: (p, v) => Math.round(((p.x - 8) + (p.y - bentMetrics(v).top)) / 1.1) },
  ]],
  'arrow-curved': [120, curvedArrow, [HEAD(36, 20, 50), SHAFT(26, 10, 36), BEND(40, 15, 85, '%')], [
    { knobIndex: 0, at: (v) => ({ x: curvedMetrics(v).neck, y: 10 }), valueAt: (p) => Math.round(118 - p.x) },
    { knobIndex: 1, at: (v) => ({ x: 4 + curvedMetrics(v).width, y: 86 }), valueAt: (p) => Math.round(p.x - 4) },
    {
      knobIndex: 2,
      at: (v) => {
        const m = curvedMetrics(v), s = 0.125 + 0.375 * m.pull;
        return { x: 4 + (m.neck - 4) * s, y: m.top + (98 - m.top) * s };
      },
      valueAt: (p, v) => {
        const m = curvedMetrics(v);
        const s = ((p.x - 4) / Math.max(1, m.neck - 4) + (p.y - m.top) / Math.max(1, 98 - m.top)) / 2;
        return Math.round(((s - 0.125) / 0.375) * 100);
      },
    },
  ]],
  'arrow-both': [150, twoWayArrow, [HEAD(44, 15, 60), SHAFT(32, 10, 70, '%'), CORNERS(2)], [
    { knobIndex: 0, at: ([head = 44]) => ({ x: 148 - head, y: 10 }), valueAt: (p) => Math.round(148 - p.x) },
    { knobIndex: 1, at: ([, shaft = 32]) => ({ x: 75, y: 50 - shaft / 2 }), valueAt: (p) => Math.round(2 * (50 - p.y)) },
    cornerHandle(2, 148, 50, -1, 0, 1.6),
  ]],
  'arrow-circle': [100, circleArrow],
  chevron: [90, ([round = 2]) => [roundedPolygon([{ x: 2, y: 2 }, { x: 50, y: 2 }, { x: 88, y: 50 }, { x: 50, y: 98 }, { x: 2, y: 98 }, { x: 40, y: 50 }], round)],
    [CORNERS(2)], [cornerHandle(0, 88, 50, -1, 0, 1.4)]],
  burst: [100, ([points = 16, depth = 24]) => [closedPolygon(starFitted(points, depth, 100).points)],
    [POINTS(16, 8, 32, 'burst'), DEPTH(24, 'burst', 60)],
    starHandles(100, { pointsIndex: 0, depthIndex: 1 })],
  rosette: [100, rosette,
    [POINTS(14, 8, 24, 'rosette')], [{
      knobIndex: 0,
      at: ([points = 14]) => { const a = -Math.PI / 2 + TAU / points; return { x: 50 + Math.cos(a) * 50, y: 50 + Math.sin(a) * 50 }; },
      valueAt: (p) => {
        let angle = Math.atan2(p.y - 50, p.x - 50) + Math.PI / 2;
        if (angle <= 0) angle += TAU;
        return angle > Math.PI * 1.5 ? 99 : Math.round(TAU / angle);
      },
    }]],
  ribbon: [200, 'M2 22C66 4 134 4 198 22L182 52 198 82C134 64 66 64 2 82L18 52Z'],
  tag: [150, ([round = 8]) => {
    const outer = roundedPolygon([{ x: 2, y: 50 }, { x: 38, y: 6 }, { x: 148, y: 6 }, { x: 148, y: 94 }, { x: 38, y: 94 }], round);
    return [outer, holeIn(outer, ellipseSubpath(32, 50, 7, 7))];
  }, [CORNERS(8, 22)], [cornerHandle(0, 148, 6, -1, 1)]],
  flag: [150, ([round = 2]) => [roundedPolygon([{ x: 2, y: 2 }, { x: 148, y: 2 }, { x: 122, y: 50 }, { x: 148, y: 98 }, { x: 2, y: 98 }], round)],
    [CORNERS(2, 20)], [cornerHandle(0, 2, 2, 1, 1)]],
  check: [110, ([round = 2]) => [roundedPolygon([{ x: 2, y: 56 }, { x: 18, y: 40 }, { x: 40, y: 62 }, { x: 92, y: 6 }, { x: 108, y: 22 }, { x: 40, y: 94 }], round)],
    [CORNERS(2)], [cornerHandle(0, 40, 94, 0, -1, 1.4)]],
  cross: [100, ([round = 2]) => [roundedPolygon([{ x: 18, y: 2 }, { x: 50, y: 34 }, { x: 82, y: 2 }, { x: 98, y: 18 }, { x: 66, y: 50 }, { x: 98, y: 82 }, { x: 82, y: 98 },
    { x: 50, y: 66 }, { x: 18, y: 98 }, { x: 2, y: 82 }, { x: 34, y: 50 }, { x: 2, y: 18 }], round)],
    [CORNERS(2)], [cornerHandle(0, 18, 2, 1, 1, 1, 6)]],
  plus: [100, ([round = 2]) => [roundedPolygon([{ x: 38, y: 2 }, { x: 62, y: 2 }, { x: 62, y: 38 }, { x: 98, y: 38 }, { x: 98, y: 62 }, { x: 62, y: 62 }, { x: 62, y: 98 },
    { x: 38, y: 98 }, { x: 38, y: 62 }, { x: 2, y: 62 }, { x: 2, y: 38 }, { x: 38, y: 38 }], round)],
    [CORNERS(2)], [cornerHandle(0, 38, 2, 1, 1, 1, 6)]],
  pin: [76, () => {
    const [outer] = svg('M38 98C18 72 2 56 2 36 2 16 18 2 38 2S74 16 74 36C74 56 58 72 38 98Z');
    return outer ? [outer, holeIn(outer, ellipseSubpath(38, 36, 13, 13))] : [];
  }],
  moon: [100, 'M40.9 2.9A40 40 0 1 0 97.1 59.1A48 48 0 1 1 40.9 2.9Z'],
  drop: [72, 'M36 2S2 44 2 64C2 84 17 98 36 98S70 84 70 64C70 44 36 2 36 2Z'],
  cloud: [150, 'M36 96C17 96 2 82 2 64 2 46 17 33 35 34 40 15 57 2 78 2 101 2 119 18 122 40 138 42 148 54 148 68 148 84 135 96 118 96Z'],
  sun: [100, sun],
  leaf: [100, 'M2 98C2 44 38 4 98 2 96 58 58 98 2 98Z'],
  arch: [80, archFrame, [CORNERS(0, 20)], [cornerHandle(0, 2, 98, 1, -1)]],
  oval: [76, () => [ellipseSubpath(38, 50, 36, 48)]],
  pill: [200, 'M50 2H150A48 48 0 0 1 150 98H50A48 48 0 0 1 50 2Z'],
  ticket: [180, ticketFrame, [CORNERS(8, 16)], [cornerHandle(0, 2, 2, 1, 1)]],
  film: [140, film],
  stamp: [75, stamp],
};

let catalog: readonly ReadyShape[] | null = null;

/** Every ready shape, read once. A drawing that will not read is left out rather than drawn broken. */
export function readyShapes(): readonly ReadyShape[] {
  catalog ??= READY_SHAPE_KEYS.flatMap((key) => {
    const [width, source, knobs = [], handles = []] = DRAWN[key];
    const [name, group] = READY_SHAPE_NAMES[key];
    const outlineFor = (values: readonly number[]) => (typeof source === 'string' ? svg(source) : source(values));
    const outline = outlineFor(knobs.map((each) => each.start));
    return outline.length > 0 ? [{ key, name, group, aspect: width / 100, outline, knobs, outlineFor, handles }] : [];
  });
  return catalog;
}

export function readyShapeByKey(key: string): ReadyShape | null {
  return readyShapes().find((shape) => shape.key === key) ?? null;
}

function normalizedValues(kind: ReadyShape, raw: readonly number[]): number[] {
  return kind.knobs.map((each, index) => {
    const value = raw[index];
    return typeof value === 'number' && Number.isFinite(value) ? clamp(Math.round(value), each.min, each.max) : each.start;
  });
}

/** The shape stretched into a drag box: an ordinary vector path, editable with the Direct Selection tool like any other. */
export function readyShapePath(shape: Pick<ReadyShape, 'aspect' | 'outline' | 'outlineFor'>, rect: Box, values?: readonly number[]): VectorPath {
  const outline = values ? shape.outlineFor(values) : shape.outline;
  const sx = rect.w / (shape.aspect * 100), sy = rect.h / 100;
  const place = (point: Point) => ({ x: rect.x + point.x * sx, y: rect.y + point.y * sy });
  return {
    subpaths: outline.map(({ closed, anchors }) => ({
      closed,
      anchors: anchors.map(({ x, y, hIn, hOut }) => ({ ...place({ x, y }), ...(hIn ? { hIn: place(hIn) } : {}), ...(hOut ? { hOut: place(hOut) } : {}) })),
    })),
  };
}

/** Anchors and handles together: unlike a flattened outline, this box moves and scales exactly with the path. */
function controlBounds(path: VectorPath): Box | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { anchors } of path.subpaths) {
    for (const { x, y, hIn, hOut } of anchors) {
      for (const p of [{ x, y }, ...(hIn ? [hIn] : []), ...(hOut ? [hOut] : [])]) {
        left = Math.min(left, p.x); top = Math.min(top, p.y); right = Math.max(right, p.x); bottom = Math.max(bottom, p.y);
      }
    }
  }
  return right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : null;
}

function isSamePath(a: VectorPath, b: VectorPath, slack: number): boolean {
  const near = (p?: Point | null, q?: Point | null) => (!p && !q) || Boolean(p && q && Math.abs(p.x - q.x) <= slack && Math.abs(p.y - q.y) <= slack);
  return a.subpaths.length === b.subpaths.length && a.subpaths.every((subpath, index) => {
    const other = b.subpaths[index]!;
    return other.anchors.length === subpath.anchors.length
      && subpath.anchors.every((anchor, at) => near(anchor, other.anchors[at]) && near(anchor.hIn, other.anchors[at]!.hIn) && near(anchor.hOut, other.anchors[at]!.hOut));
  });
}

/**
 * The box a drawn ready shape fills now. Moving or resizing its layer moves its path but not the box it was drawn
 * into, so that box is carried along by the path's own bounds; null once the path was edited by hand, whose edits
 * a re-made outline would throw away.
 */
export function readyShapeBoxNow(shape: VectorShape): Box | null {
  const ready = shape.ready, kind = ready ? readyShapeByKey(ready.key) : null;
  if (!ready || !kind) return null;
  const values = normalizedValues(kind, ready.values);
  const matches = (at: Box) => isSamePath(readyShapePath(kind, at, values), shape.path, Math.max(at.w, at.h) * 0.002 + 0.01);
  if (matches(ready.box)) return ready.box;
  const was = controlBounds(readyShapePath(kind, ready.box, values)), now = controlBounds(shape.path);
  if (!was || !now) return null;
  const sx = now.w / was.w, sy = now.h / was.h;
  const moved = { x: now.x + (ready.box.x - was.x) * sx, y: now.y + (ready.box.y - was.y) * sy, w: ready.box.w * sx, h: ready.box.h * sy };
  return matches(moved) ? moved : null;
}

/** The drawn shape re-made with new numbers in the box it fills now; null when it cannot be (see `readyShapeBoxNow`). */
export function retunedReadyShape(shape: VectorShape, values: readonly number[]): VectorShape | null {
  const at = readyShapeBoxNow(shape), kind = shape.ready ? readyShapeByKey(shape.ready.key) : null;
  if (!at || !kind) return null;
  const next = normalizedValues(kind, values);
  return { ...shape, path: readyShapePath(kind, at, next), ready: { key: kind.key, values: next, box: at } };
}

/** The numbers of a drawn ready shape, or null when it has none or was edited by hand. */
export function knobsOfReadyShape(shape: VectorShape): { readonly key: ReadyShapeKey; readonly knobs: readonly ReadyShapeKnob[]; readonly values: readonly number[] } | null {
  const ready = shape.ready, kind = ready ? readyShapeByKey(ready.key) : null;
  if (!ready || !kind || kind.knobs.length === 0 || !readyShapeBoxNow(shape)) return null;
  return { key: kind.key, knobs: kind.knobs, values: normalizedValues(kind, ready.values) };
}

/** Under this size on screen a shape's inner handles would pile onto its corners. */
const MIN_SIDE_SCREEN_PX = 48;
/** Minimum screen distance between two handles of the same shape. */
const MIN_HANDLE_GAP_PX = 14;

/** The on-canvas handles of every unedited ready shape in `content`, projected to document space. */
export function readyShapeGrips(layer: Layer, content: VectorContent, zoom: number): ReadyShapeGrip[] {
  return content.shapes.flatMap((shape, shapeIndex) => {
    const ready = shape.ready, kind = ready ? readyShapeByKey(ready.key) : null;
    const at = ready && kind && kind.handles.length > 0 ? readyShapeBoxNow(shape) : null;
    if (!ready || !kind || !at) return [];
    const a = trySourceToDocumentPoint(layer, { x: at.x, y: at.y });
    const b = trySourceToDocumentPoint(layer, { x: at.x + at.w, y: at.y });
    const d = trySourceToDocumentPoint(layer, { x: at.x, y: at.y + at.h });
    if (!a || !b || !d) return [];
    if (Math.min(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(d.x - a.x, d.y - a.y)) * zoom < MIN_SIDE_SCREEN_PX) return [];
    const values = normalizedValues(kind, ready.values);
    const sx = at.w / (kind.aspect * 100), sy = at.h / 100;
    const placed: ReadyShapeGrip[] = [];
    kind.handles.forEach((handle, anchorIndex) => {
      const local = handle.at(values);
      const documentPoint = trySourceToDocumentPoint(layer, { x: at.x + local.x * sx, y: at.y + local.y * sy });
      if (!documentPoint) return;
      if (placed.some((other) => Math.hypot(other.documentPoint.x - documentPoint.x, other.documentPoint.y - documentPoint.y) * zoom < MIN_HANDLE_GAP_PX)) return;
      placed.push({ ref: { shapeIndex, subpathIndex: -1, anchorIndex }, documentPoint, label: kind.knobs[handle.knobIndex]!.label });
    });
    return placed;
  });
}

/** `content` with one handle of a shape pulled to `sourcePoint` (layer pixels), and the number that changed, in words. */
export function dragReadyShapeGrip(
  content: VectorContent, shapeIndex: number, gripIndex: number, sourcePoint: Point,
): { readonly content: VectorContent; readonly readout: string } | null {
  const shape = content.shapes[shapeIndex];
  const ready = shape?.ready, kind = ready ? readyShapeByKey(ready.key) : null;
  const handle = kind?.handles[gripIndex], at = shape && handle ? readyShapeBoxNow(shape) : null;
  if (!shape || !ready || !kind || !handle || !at) return null;
  const values = normalizedValues(kind, ready.values);
  const local = { x: ((sourcePoint.x - at.x) * (kind.aspect * 100)) / at.w, y: ((sourcePoint.y - at.y) * 100) / at.h };
  const targetKnob = kind.knobs[handle.knobIndex]!;
  const nextValue = clamp(handle.valueAt(local, values), targetKnob.min, targetKnob.max);
  const nextValues = values.map((each, index) => (index === handle.knobIndex ? nextValue : each));
  const nextShape = retunedReadyShape(shape, nextValues);
  if (!nextShape) return null;
  return {
    content: { ...content, shapes: content.shapes.map((each, index) => (index === shapeIndex ? nextShape : each)) },
    readout: `${targetKnob.label} ${nextValue}${targetKnob.unit ?? ''}`,
  };
}
