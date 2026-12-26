import { measureTextInkBounds } from '@/lib/text/text';
import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import {
  layerHasLockedAncestry,
  layerHasVisibleAncestry,
  rotatePointAround,
  tryDocumentToSourcePoint,
  trySourceToDocumentPoint,
} from '@/lib/layer/layerTransform';
import { growShapeLayer, planNewShapeLayer, type ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import { createGroupLayer, createId, createRasterLayer, createTextContent, type Layer, type TextContent } from '@/model/Layer';
import { shapeWithWords, type ShapeWithWords } from '@/model/shapeWithWords';
import { isSizeLineShape, pointToSegmentDistance, SIZE_SHAFT_PREFIX } from '@/model/sizeLineIdentity';
import { validateVectorContent, type VectorContent, type VectorShape, type VectorSubpath } from '@/model/VectorContent';
import { layerName } from '@/state/editorStateHelpers';

import type { SizeLineStyle } from './measureStore';

export { isSizeLineShape, SIZE_SHAFT_PREFIX };

export type Point = { readonly x: number; readonly y: number };

const SIZE_EXT_PREFIX = 'size-ext-';
const SIZE_MARKS_PREFIX = 'size-marks-';
const SIZE_PLATE_PREFIX = 'size-plate-';

/** Geometric-mean frame reference so tall or panoramic photos stay readable at Fit without oversizing squares. */
function frameScale(frame: { readonly width: number; readonly height: number }): number {
  return Math.sqrt(frame.width * frame.height);
}

/** The thickness of a size line on this photo: thin, yet still crisp on a 24 MP photo seen whole. */
export function sizeLineWidth(frame: { readonly width: number; readonly height: number }): number {
  return Math.max(2, Math.round(frameScale(frame) / 580));
}

/** Font size of a size line's number: readable at a glance on normal and tall photos, never a headline. */
export function sizeLineFontSize(frame: { readonly width: number; readonly height: number }): number {
  const shortSideCap = Math.max(14, Math.round(Math.min(frame.width, frame.height) * 0.08));
  return Math.max(14, Math.min(shortSideCap, Math.round(frameScale(frame) / 50)));
}

/** Unit normal perpendicular to start -> end (rotated +90° in screen space). */
export function lineNormal(start: Point, end: Point): Point {
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  return { x: -(end.y - start.y) / length, y: (end.x - start.x) / length };
}

/** The angle words along the line are read at: never upside down. */
export function readableAngle(start: Point, end: Point): number {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  return angle > Math.PI / 2 ? angle - Math.PI : angle <= -Math.PI / 2 ? angle + Math.PI : angle;
}

const open = (...points: Point[]): VectorSubpath => ({ closed: false, anchors: points.map(({ x, y }) => ({ x, y })) });
const closed = (...points: Point[]): VectorSubpath => ({ closed: true, anchors: points.map(({ x, y }) => ({ x, y })) });

/** Breathing gap between the measured object edge and the start of the extension tick. */
function extensionGap(standoff: number, width: number): number {
  return Math.min(Math.abs(standoff) * 0.35, width * 3.5);
}

/** Recovers the exact signed standoff distance from a witness extension start and dimension start. */
function recoverStandoff(dimStart: Point, dimEnd: Point, extStart: Point, width: number): number {
  const normal = lineNormal(dimStart, dimEnd);
  const dx = dimStart.x - extStart.x, dy = dimStart.y - extStart.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.5) return 0;
  const sign = (dx * normal.x + dy * normal.y) >= 0 ? 1 : -1;
  const threshold = width * 6.5;
  const magnitude = d <= threshold ? d / 0.65 : d + width * 3.5;
  return sign * magnitude;
}

/** Whether a Size line (group and both children) is visible on the photo. */
export function isSizeLineVisible(document: Document, pair: ShapeWithWords): boolean {
  return layerHasVisibleAncestry(document, pair.shape) && layerHasVisibleAncestry(document, pair.text);
}

/** Whether a Size line (group or either child) is locked against editing. */
export function isSizeLineLocked(document: Pick<Document, 'layers'>, pair: ShapeWithWords): boolean {
  return layerHasLockedAncestry(document, pair.shape) || layerHasLockedAncestry(document, pair.text);
}

/** Capsule geometry of a Size line's readable number pill in document pixels. */
export interface LabelPillGeometry {
  readonly a: Point;
  readonly b: Point;
  readonly radius: number;
}

/** What a live Size line on a document holds, recovered straight from its ordinary vector + text layers. */
export interface LiveSizeLine {
  readonly pair: ShapeWithWords;
  /** The two points on the measured edge of the thing, in document pixels. */
  readonly measureStart: Point;
  readonly measureEnd: Point;
  /** The two ends of the visible dimension shaft, in document pixels. */
  readonly dimStart: Point;
  readonly dimEnd: Point;
  /** Signed perpendicular offset from the measured edge to the dimension shaft. */
  readonly standoff: number;
  readonly style: SizeLineStyle;
  readonly label: string;
  /** Capsule geometry of the number's pill plate in document pixels, for accurate hit-testing. */
  readonly labelPill: LabelPillGeometry;
}

/** Reads a Size line's live document-space geometry from its ShapeWithWords group, or null if not a Size line. */
export function readSizeLine(pair: ShapeWithWords): LiveSizeLine | null {
  const shapes = pair.shape.vector?.shapes;
  if (!shapes) return null;
  const shaft = shapes.find((shape) => shape.id.startsWith(SIZE_SHAFT_PREFIX));
  const anchors = shaft?.path.subpaths[0]?.anchors;
  if (!shaft || !anchors || anchors.length < 2) return null;

  const dimStart = trySourceToDocumentPoint(pair.shape, anchors[0]!);
  const dimEnd = trySourceToDocumentPoint(pair.shape, anchors[1]!);
  if (!dimStart || !dimEnd) return null;

  const ext = shapes.find((shape) => shape.id.startsWith(SIZE_EXT_PREFIX));
  const extAnchor = ext?.path.subpaths[0]?.anchors[0];
  const extStart = extAnchor ? trySourceToDocumentPoint(pair.shape, extAnchor) : null;
  const standoff = extStart ? recoverStandoff(dimStart, dimEnd, extStart, shaft.stroke.width) : 0;
  const normal = lineNormal(dimStart, dimEnd);
  const measureStart = { x: dimStart.x - normal.x * standoff, y: dimStart.y - normal.y * standoff };
  const measureEnd = { x: dimEnd.x - normal.x * standoff, y: dimEnd.y - normal.y * standoff };

  const marks = shapes.find((shape) => shape.id.startsWith(SIZE_MARKS_PREFIX));
  const ends: SizeLineStyle['ends'] = marks?.fill.enabled
    ? 'arrows'
    : marks && marks.stroke.width > shaft.stroke.width * 2
      ? 'dots'
      : 'bars';
  const ink: SizeLineStyle['ink'] = shaft.stroke.color.toLowerCase() === '#ffffff' ? 'light' : 'dark';

  const mid = { x: (dimStart.x + dimEnd.x) / 2, y: (dimStart.y + dimEnd.y) / 2 };
  const plate = shapes.find((shape) => shape.id.startsWith(SIZE_PLATE_PREFIX));
  const plateAnchors = plate?.path.subpaths[0]?.anchors;
  const plateA = plateAnchors?.[0] ? trySourceToDocumentPoint(pair.shape, plateAnchors[0]) : null;
  const plateB = plateAnchors?.[1] ? trySourceToDocumentPoint(pair.shape, plateAnchors[1]) : null;
  const labelPill: LabelPillGeometry = plate && plateA && plateB
    ? { a: plateA, b: plateB, radius: Math.max(8, plate.stroke.width / 2) }
    : { a: mid, b: mid, radius: 18 };

  return {
    pair,
    measureStart,
    measureEnd,
    dimStart,
    dimEnd,
    standoff,
    style: { ends, ink },
    label: pair.text.text?.content ?? '',
    labelPill,
  };
}

/** Finds live Size lines on the document, optionally filtering out hidden or locked ones. */
export function findSizeLines(
  document: Document,
  options?: { readonly visibleOnly?: boolean; readonly unlockedOnly?: boolean },
): LiveSizeLine[] {
  const found: LiveSizeLine[] = [];
  for (const layer of document.layers) {
    if (!layer.vector || !isSizeLineShape(layer)) continue;
    const pair = shapeWithWords(document, layer);
    if (!pair) continue;
    if (options?.visibleOnly && !isSizeLineVisible(document, pair)) continue;
    if (options?.unlockedOnly && isSizeLineLocked(document, pair)) continue;
    const live = readSizeLine(pair);
    if (live) found.push(live);
  }
  return found;
}

/**
 * Solves the document-space measured endpoint and signed standoff when dragging a live Size line's
 * visible offset end handle to `handleTarget`, keeping the handle locked to the cursor at every
 * rotation angle and preserving the shaft's world side when one end crosses past the other.
 */
export function solveLiveEndDrag(
  fixed: Point,
  end: 'start' | 'end',
  handleTarget: Point,
  prevStart: Point,
  prevEnd: Point,
  prevStandoff: number,
): { readonly point: Point; readonly standoff: number } {
  if (Math.abs(prevStandoff) < 0.5) return { point: handleTarget, standoff: prevStandoff };
  const prevNormal = lineNormal(prevStart, prevEnd);
  const prevSign = Math.sign(prevStandoff);
  const prevSide = { x: prevNormal.x * prevSign, y: prevNormal.y * prevSign };
  const dx = handleTarget.x - fixed.x;
  const dy = handleTarget.y - fixed.y;
  const dist = Math.hypot(dx, dy);
  const absS = Math.abs(prevStandoff);

  if (dist <= absS + 2) {
    return {
      point: { x: handleTarget.x - prevNormal.x * prevStandoff, y: handleTarget.y - prevNormal.y * prevStandoff },
      standoff: prevStandoff,
    };
  }

  const length = Math.sqrt(dist * dist - absS * absS);
  const alpha = Math.atan2(dy, dx);
  const solveFor = (standoff: number) => {
    const signed = end === 'end' ? standoff : -standoff;
    const phi = alpha - Math.atan2(signed, length);
    const point: Point = { x: fixed.x + length * Math.cos(phi), y: fixed.y + length * Math.sin(phi) };
    const start = end === 'end' ? fixed : point;
    const finish = end === 'end' ? point : fixed;
    const normal = lineNormal(start, finish);
    const sign = Math.sign(standoff);
    const alignment = (normal.x * sign) * prevSide.x + (normal.y * sign) * prevSide.y;
    return { point, standoff, alignment };
  };

  const same = solveFor(prevStandoff);
  const flipped = solveFor(-prevStandoff);
  const best = flipped.alignment > same.alignment ? flipped : same;
  return { point: best.point, standoff: best.standoff };
}

/** Shortest distance between segments AB and CD. */
function segmentsDistance(a: Point, b: Point, c: Point, d: Point): number {
  // Check intersection first.
  const cross = (o: Point, p: Point, q: Point) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(
    pointToSegmentDistance(a, c, d),
    pointToSegmentDistance(b, c, d),
    pointToSegmentDistance(c, a, b),
    pointToSegmentDistance(d, a, b),
  );
}

/**
 * Picks a clean perpendicular standoff distance for a new size line so it keeps its distance from the measured edge
 * and from every existing size line on the photo (width, height, depth and stacked dimensions never collide).
 */
export function chooseStandoff(
  frame: { readonly width: number; readonly height: number },
  measureStart: Point,
  measureEnd: Point,
  existing: readonly Pick<LiveSizeLine, 'measureStart' | 'measureEnd' | 'dimStart' | 'dimEnd'>[],
): number {
  const length = Math.hypot(measureEnd.x - measureStart.x, measureEnd.y - measureStart.y);
  if (length < 4) return 0;
  const normal = lineNormal(measureStart, measureEnd);
  const fontSize = sizeLineFontSize(frame);
  const base = Math.max(22, Math.round(Math.min(frame.width, frame.height) * 0.036));
  const step = Math.max(28, Math.round(fontSize * 1.95));
  const margin = Math.max(16, Math.round(fontSize * 1.05));
  const mid = { x: (measureStart.x + measureEnd.x) / 2, y: (measureStart.y + measureEnd.y) / 2 };

  // Prefer stepping away from the product's center (centroid of existing measurements) or away from the photo center.
  let refX = frame.width / 2, refY = frame.height / 2;
  if (existing.length > 0) {
    let sx = 0, sy = 0;
    for (const line of existing) {
      sx += (line.measureStart.x + line.measureEnd.x) / 2;
      sy += (line.measureStart.y + line.measureEnd.y) / 2;
    }
    refX = sx / existing.length;
    refY = sy / existing.length;
  }
  const awayDot = (mid.x - refX) * normal.x + (mid.y - refY) * normal.y;
  const defaultSign = Math.abs(awayDot) > Math.min(frame.width, frame.height) * 0.04
    ? (awayDot >= 0 ? 1 : -1)
    // Near the exact center: prefer downward for horizontal lines, outward-left/right for vertical.
    : (Math.abs(normal.y) >= Math.abs(normal.x) ? (normal.y >= 0 ? 1 : -1) : (normal.x >= 0 ? 1 : -1));

  const fits = (offset: number): boolean => {
    const ds = { x: measureStart.x + normal.x * offset, y: measureStart.y + normal.y * offset };
    const de = { x: measureEnd.x + normal.x * offset, y: measureEnd.y + normal.y * offset };
    return ds.x >= margin && ds.x <= frame.width - margin && ds.y >= margin && ds.y <= frame.height - margin
      && de.x >= margin && de.x <= frame.width - margin && de.y >= margin && de.y <= frame.height - margin;
  };

  const clearOfOthers = (offset: number): boolean => {
    const ds = { x: measureStart.x + normal.x * offset, y: measureStart.y + normal.y * offset };
    const de = { x: measureEnd.x + normal.x * offset, y: measureEnd.y + normal.y * offset };
    const dm = { x: (ds.x + de.x) / 2, y: (ds.y + de.y) / 2 };
    const minLineGap = step * 0.82;
    const minMidGap = fontSize * 2.4;
    for (const other of existing) {
      const om = { x: (other.dimStart.x + other.dimEnd.x) / 2, y: (other.dimStart.y + other.dimEnd.y) / 2 };
      if (Math.hypot(dm.x - om.x, dm.y - om.y) < minMidGap) return false;
      if (segmentsDistance(ds, de, other.dimStart, other.dimEnd) < minLineGap) return false;
    }
    return true;
  };

  const candidates: number[] = [];
  for (let k = 0; k < 5; k += 1) candidates.push(defaultSign * (base + k * step));
  for (let k = 0; k < 4; k += 1) candidates.push(-defaultSign * (base + k * step));

  for (const offset of candidates) {
    if (fits(offset) && clearOfOthers(offset)) return offset;
  }
  for (const offset of candidates) {
    if (fits(offset)) return offset;
  }
  return 0;
}

/** Crisp filled arrow triangles pointing outward at both ends of the shaft. */
function arrowTriangles(start: Point, end: Point, width: number, pad = 0): VectorSubpath[] {
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const ux = (end.x - start.x) / length, uy = (end.y - start.y) / length;
  const px = -uy, py = ux;
  const headLen = Math.min(width * 4.4, length * 0.35);
  const headHalf = headLen * 0.48;

  const tri = (tip: Point, inwardX: number, inwardY: number): VectorSubpath => {
    const t = { x: tip.x - inwardX * pad, y: tip.y - inwardY * pad };
    const baseX = tip.x + inwardX * (headLen + pad * 0.7);
    const baseY = tip.y + inwardY * (headLen + pad * 0.7);
    const half = headHalf + pad * 0.85;
    return closed(t, { x: baseX + px * half, y: baseY + py * half }, { x: baseX - px * half, y: baseY - py * half });
  };
  return [tri(start, ux, uy), tri(end, -ux, -uy)];
}

/** End bar ticks perpendicular to the shaft. */
function barTicks(start: Point, end: Point, width: number): VectorSubpath[] {
  const normal = lineNormal(start, end);
  const reach = width * 3.8;
  return [start, end].map((at) => open(
    { x: at.x - normal.x * reach, y: at.y - normal.y * reach },
    { x: at.x + normal.x * reach, y: at.y + normal.y * reach },
  ));
}

/** Short round-capped segments forming crisp end dots. */
function endDots(start: Point, end: Point, width: number): VectorSubpath[] {
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const nudge = width * 0.05;
  return [start, end].map((at) => open(
    at,
    { x: at.x + ((end.x - start.x) / length) * nudge, y: at.y + ((end.y - start.y) / length) * nudge },
  ));
}

/** Witness / extension lines connecting the measured edge to the offset dimension shaft. */
function extensionSubpaths(measureStart: Point, measureEnd: Point, standoff: number, width: number): VectorSubpath[] {
  if (Math.abs(standoff) < 4) return [];
  const normal = lineNormal(measureStart, measureEnd);
  const sign = Math.sign(standoff);
  const gap = extensionGap(standoff, width);
  const overshoot = width * 2.4;
  return [measureStart, measureEnd].map((at) => open(
    { x: at.x + normal.x * sign * gap, y: at.y + normal.y * sign * gap },
    { x: at.x + normal.x * (standoff + sign * overshoot), y: at.y + normal.y * (standoff + sign * overshoot) },
  ));
}

/** Computes the centered text layer and its ink width at document coordinates. */
function plannedNumberLayer(
  document: Pick<Document, 'width' | 'height'>,
  label: string,
  center: Point,
  angle: number,
  ink: string,
  fontSize: number,
  baseLayer: Layer,
  customText?: Partial<TextContent>,
): { readonly layer: Layer; readonly inkWidth: number } {
  const start: TextContent = {
    ...createTextContent(document.width, document.height),
    ...customText,
    align: 'center',
    bold: false,
    color: ink,
    content: label,
    fontSize,
    fontWeight: 600,
    letterSpacing: 0,
    lineHeight: 1.1,
    overflow: 'visible',
    x: Math.round(center.x),
    y: Math.round(center.y),
  };
  const bounds = measureTextInkBounds(start, 0);
  // Center vertically on capitals so a German decimal comma ("61,5 cm") does not lift the baseline.
  const caps = measureTextInkBounds({ ...start, content: 'H' }, 0);
  const verticalMid = caps ? (caps.top + caps.bottom) / 2 : bounds ? (bounds.top + bounds.bottom) / 2 : center.y;
  const centered = bounds
    ? { ...start, x: start.x + center.x - (bounds.left + bounds.right) / 2, y: start.y + center.y - verticalMid }
    : start;
  const resetBase: Layer = {
    ...baseLayer,
    name: label,
    offset: { x: 0, y: 0 },
    size: { w: document.width, h: document.height },
    sourceSize: { w: document.width, h: document.height },
    rotation: 0,
    quad: undefined,
    text: centered,
  };
  const flat = planNewPointTextLayerV1(resetBase);
  const { h, w } = flat.size;
  const middle = rotatePointAround({ x: flat.offset.x + w / 2, y: flat.offset.y + h / 2 }, center, angle);
  const layer = angle === 0 ? flat : { ...flat, rotation: angle, offset: { x: middle.x - w / 2, y: middle.y - h / 2 } };
  return { layer, inkWidth: bounds ? bounds.right - bounds.left : fontSize * label.length * 0.6 };
}

/** Builds all VectorShapes for a Size line in document coordinates. */
function buildSizeLineVector(
  frame: { readonly width: number; readonly height: number },
  measureStart: Point,
  measureEnd: Point,
  standoff: number,
  inkWidth: number,
  fontSize: number,
  style: SizeLineStyle,
): { readonly vector: VectorContent; readonly labelCenter: Point; readonly angle: number } | null {
  const normal = lineNormal(measureStart, measureEnd);
  const dimStart = { x: measureStart.x + normal.x * standoff, y: measureStart.y + normal.y * standoff };
  const dimEnd = { x: measureEnd.x + normal.x * standoff, y: measureEnd.y + normal.y * standoff };
  const shaftLength = Math.hypot(dimEnd.x - dimStart.x, dimEnd.y - dimStart.y);
  if (shaftLength < 2) return null;

  const width = sizeLineWidth(frame);
  const ink = style.ink === 'dark' ? '#141414' : '#ffffff';
  const ground = style.ink === 'dark' ? '#ffffff' : '#141414';
  const angle = readableAngle(dimStart, dimEnd);
  const plateHeight = fontSize * 1.56;
  const plateWidth = Math.max(plateHeight, inkWidth + fontSize * 1.35);
  const plateHalf = Math.max(0, plateWidth - plateHeight) / 2;

  // Center the number on the line; if the line is too short to fit the pill without hiding its ends, nudge just outside.
  const mid = { x: (dimStart.x + dimEnd.x) / 2, y: (dimStart.y + dimEnd.y) / 2 };
  const outSign = standoff !== 0 ? Math.sign(standoff) : (normal.y >= 0 ? 1 : -1);
  const labelCenter = shaftLength < plateWidth + width * 8
    ? { x: mid.x + normal.x * outSign * (plateHeight * 0.78), y: mid.y + normal.y * outSign * (plateHeight * 0.78) }
    : mid;
  const across = { x: Math.cos(angle) * plateHalf, y: Math.sin(angle) * plateHalf };

  const stroke = (color: string, alpha: number, lineWidth: number) => ({
    color, alpha, width: lineWidth, enabled: true, align: 'center' as const, cap: 'round' as const, join: 'round' as const,
  });
  const noFill = { color: ground, alpha: 0, enabled: false };
  const noStroke = { color: ground, alpha: 0, width: 0, enabled: false };

  const extPaths = extensionSubpaths(measureStart, measureEnd, standoff, width);
  const extWidth = Math.max(1.25, width * 0.72);
  const haloWidth = width * 2.5;

  // Shorten the arrow shaft's halo slightly so arrow tips stay razor-sharp with no bulbous halo.
  const ux = (dimEnd.x - dimStart.x) / shaftLength, uy = (dimEnd.y - dimStart.y) / shaftLength;
  const arrowInset = style.ends === 'arrows' ? Math.min(width * 2.2, shaftLength * 0.25) : 0;
  const shaftHaloStart = { x: dimStart.x + ux * arrowInset, y: dimStart.y + uy * arrowInset };
  const shaftHaloEnd = { x: dimEnd.x - ux * arrowInset, y: dimEnd.y - uy * arrowInset };

  const shapes: VectorShape[] = [];
  if (extPaths.length > 0) {
    shapes.push({ id: createId('size-halo-ext'), path: { subpaths: extPaths }, fill: noFill, stroke: stroke(ground, 0.65, extWidth + width * 1.4) });
    shapes.push({ id: createId(SIZE_EXT_PREFIX.slice(0, -1)), path: { subpaths: extPaths }, fill: noFill, stroke: stroke(ink, 0.85, extWidth) });
  }

  // Shaft halo + crisp ink shaft (always subpath 0 of SIZE_SHAFT_PREFIX with exact [dimStart, dimEnd] anchors).
  shapes.push({ id: createId('size-halo-shaft'), path: { subpaths: [open(shaftHaloStart, shaftHaloEnd)] }, fill: noFill, stroke: stroke(ground, 0.78, haloWidth) });
  if (style.ends === 'bars') {
    const bars = barTicks(dimStart, dimEnd, width);
    shapes.push({ id: createId('size-halo-marks'), path: { subpaths: bars }, fill: noFill, stroke: stroke(ground, 0.78, haloWidth) });
    shapes.push({ id: createId(SIZE_SHAFT_PREFIX.slice(0, -1)), path: { subpaths: [open(dimStart, dimEnd)] }, fill: noFill, stroke: stroke(ink, 1, width) });
    shapes.push({ id: createId(SIZE_MARKS_PREFIX.slice(0, -1)), path: { subpaths: bars }, fill: noFill, stroke: stroke(ink, 1, width) });
  } else if (style.ends === 'arrows') {
    const haloArrows = arrowTriangles(dimStart, dimEnd, width, Math.max(1.2, width * 0.65));
    const inkArrows = arrowTriangles(dimStart, dimEnd, width, 0);
    shapes.push({ id: createId('size-halo-marks'), path: { subpaths: haloArrows }, fill: { color: ground, alpha: 0.78, enabled: true }, stroke: noStroke });
    shapes.push({ id: createId(SIZE_SHAFT_PREFIX.slice(0, -1)), path: { subpaths: [open(dimStart, dimEnd)] }, fill: noFill, stroke: stroke(ink, 1, width) });
    shapes.push({ id: createId(SIZE_MARKS_PREFIX.slice(0, -1)), path: { subpaths: inkArrows }, fill: { color: ink, alpha: 1, enabled: true }, stroke: noStroke });
  } else {
    const dots = endDots(dimStart, dimEnd, width);
    shapes.push({ id: createId('size-halo-marks'), path: { subpaths: dots }, fill: noFill, stroke: stroke(ground, 0.78, width * 5.2) });
    shapes.push({ id: createId(SIZE_SHAFT_PREFIX.slice(0, -1)), path: { subpaths: [open(dimStart, dimEnd)] }, fill: noFill, stroke: stroke(ink, 1, width) });
    shapes.push({ id: createId(SIZE_MARKS_PREFIX.slice(0, -1)), path: { subpaths: dots }, fill: noFill, stroke: stroke(ink, 1, width * 3.6) });
  }

  // Readable capsule plate behind the number: one opaque round-capped stroke so the shaft never bleeds through at 200%.
  const platePath = open(
    { x: labelCenter.x - across.x, y: labelCenter.y - across.y },
    { x: labelCenter.x + across.x + (plateHalf === 0 ? 0.01 : 0), y: labelCenter.y + across.y },
  );
  shapes.push({ id: createId('size-halo-plate'), path: { subpaths: [platePath] }, fill: noFill, stroke: stroke(ink, 0.16, plateHeight + Math.max(2, width)) });
  shapes.push({ id: createId(SIZE_PLATE_PREFIX.slice(0, -1)), path: { subpaths: [platePath] }, fill: noFill, stroke: stroke(ground, 1, plateHeight) });

  const vector = validateVectorContent({ shapes });
  return vector ? { vector, labelCenter, angle } : null;
}

/**
 * A size line as ordinary live layers: a group holding a shape (extension lines, shaft, end marks, readable plate)
 * and a live text (the number). Editing the text changes the words, never the photo. Null when too short.
 */
export function makeSizeLine(
  document: Document,
  measureStart: Point,
  measureEnd: Point,
  label: string,
  style: SizeLineStyle,
  maxTextureSize: number,
  options?: { readonly standoff?: number },
): ShapeWithWords | null {
  if (Math.hypot(measureEnd.x - measureStart.x, measureEnd.y - measureStart.y) < 2 || !label.trim()) return null;
  const existing = findSizeLines(document, { visibleOnly: true });
  const standoff = options?.standoff ?? chooseStandoff(document, measureStart, measureEnd, existing);
  const fontSize = sizeLineFontSize(document);
  const ink = style.ink === 'dark' ? '#141414' : '#ffffff';
  const size = { width: document.width, height: document.height };
  const group = createGroupLayer({ ...size, name: layerName(document, 'Size') });

  // Measure the number first so the plate knows its exact ink width.
  const probe = createRasterLayer({ ...size, name: label, parentId: group.id });
  const initialCenter = { x: (measureStart.x + measureEnd.x) / 2, y: (measureStart.y + measureEnd.y) / 2 };
  const measured = plannedNumberLayer(document, label, initialCenter, 0, ink, fontSize, probe);
  const built = buildSizeLineVector(document, measureStart, measureEnd, standoff, measured.inkWidth, fontSize, style);
  if (!built) return null;

  const { layer: text } = plannedNumberLayer(document, label, built.labelCenter, built.angle, ink, fontSize, probe);
  const shape = planNewShapeLayer(createRasterLayer({ ...size, name: 'Size line', parentId: group.id }), built.vector, maxTextureSize);
  return { group, shape, text };
}

export interface RebuiltSizeLine {
  readonly shape: Layer;
  readonly text: Layer;
  readonly growth: ShapeLayerGrowth | null;
}

/**
 * Rebuilds an existing live Size line (for one-place restyling, endpoint dragging, or refitting its plate to edited words),
 * preserving its layer IDs and growing the shape layer if the updated geometry reaches past its current tile box.
 */
export function rebuildSizeLine(
  document: Document,
  live: LiveSizeLine,
  next: {
    readonly measureStart?: Point;
    readonly measureEnd?: Point;
    readonly standoff?: number;
    readonly label?: string;
    readonly style?: SizeLineStyle;
    readonly textContent?: TextContent;
  },
  maxTextureSize: number,
): RebuiltSizeLine | null {
  const measureStart = next.measureStart ?? live.measureStart;
  const measureEnd = next.measureEnd ?? live.measureEnd;
  const standoff = next.standoff ?? live.standoff;
  const style = next.style ?? live.style;
  const label = (next.label ?? next.textContent?.content ?? live.label).trim();
  if (Math.hypot(measureEnd.x - measureStart.x, measureEnd.y - measureStart.y) < 2 || !label) return null;

  const fontSize = next.textContent?.fontSize ?? live.pair.text.text?.fontSize ?? sizeLineFontSize(document);
  const ink = style.ink === 'dark' ? '#141414' : '#ffffff';
  const customText: Partial<TextContent> | undefined = next.textContent
    ? { fontFamily: next.textContent.fontFamily, italic: next.textContent.italic, underline: next.textContent.underline }
    : live.pair.text.text
      ? { fontFamily: live.pair.text.text.fontFamily, italic: live.pair.text.text.italic, underline: live.pair.text.text.underline }
      : undefined;

  const measured = plannedNumberLayer(document, label, { x: 0, y: 0 }, 0, ink, fontSize, live.pair.text, customText);
  const built = buildSizeLineVector(document, measureStart, measureEnd, standoff, measured.inkWidth, fontSize, style);
  if (!built) return null;

  // Map document-space anchors into the existing shape layer's local source pixels.
  const localShapes = built.vector.shapes.map((shape) => ({
    ...shape,
    path: {
      subpaths: shape.path.subpaths.map((subpath) => ({
        ...subpath,
        anchors: subpath.anchors.map((anchor) => tryDocumentToSourcePoint(live.pair.shape, anchor) ?? anchor),
      })),
    },
  }));
  const localVector = validateVectorContent({ shapes: localShapes });
  if (!localVector) return null;

  const growth = growShapeLayer(live.pair.shape, localVector, document, maxTextureSize);
  const nextShape = growth?.layer ?? { ...live.pair.shape, vector: localVector };
  const { layer: nextText } = plannedNumberLayer(document, label, built.labelCenter, built.angle, ink, fontSize, live.pair.text, customText);
  return { shape: nextShape, text: nextText, growth };
}

/**
 * Refits a Size line's readable plate and centering when the person edits its text on canvas,
 * returning null for ordinary badges or non-size shapes.
 */
export function refitSizeLineForWords(
  pair: ShapeWithWords,
  nextText: TextContent,
  document: Document,
  maxTextureSize: number,
): RebuiltSizeLine | null {
  const live = readSizeLine(pair);
  if (!live || !nextText.content.trim()) return null;
  return rebuildSizeLine(document, live, { label: nextText.content, textContent: nextText }, maxTextureSize);
}
