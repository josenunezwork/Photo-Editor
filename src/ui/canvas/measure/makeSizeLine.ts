import { layerHasLockedAncestry, layerHasVisibleAncestry, rotatePointAround, tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { measureTextInkBounds } from '@/lib/text/text';
import { growShapeLayer, planNewShapeLayer, type ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import { createGroupLayer, createId, createRasterLayer, createTextContent, type Layer, type TextContent } from '@/model/Layer';
import { shapeWithWords, type ShapeWithWords } from '@/model/shapeWithWords';
import { isSizeLineShape, SIZE_SHAFT_PREFIX, type SizeLineStyle } from '@/model/sizeLineIdentity';
import { validateVectorContent, type VectorContent, type VectorShape, type VectorSubpath } from '@/model/VectorContent';
import { layerName } from '@/state/editorStateHelpers';
import { distanceToSegment } from '@/ui/canvas/geometry/rectTransform';

export { isSizeLineShape, SIZE_SHAFT_PREFIX };
export type Point = { readonly x: number; readonly y: number };
export interface LiveSizeLine {
  readonly pair: ShapeWithWords; readonly measureStart: Point; readonly measureEnd: Point;
  readonly dimStart: Point; readonly dimEnd: Point; readonly standoff: number;
  readonly style: SizeLineStyle; readonly label: string; readonly labelPill: { readonly a: Point; readonly b: Point; readonly radius: number };
}
export interface RebuiltSizeLine { readonly shape: Layer; readonly text: Layer; readonly growth: ShapeLayerGrowth | null }

const EXT = 'size-ext-', MARKS = 'size-marks-', PLATE = 'size-plate-';
const sub = (closed: boolean, ...pts: Point[]): VectorSubpath => ({ closed, anchors: pts.map(({ x, y }) => ({ x, y })) });
const scaleOf = (f: { readonly width: number; readonly height: number }) => Math.sqrt(f.width * f.height);
export const sizeLineWidth = (f: { readonly width: number; readonly height: number }) => Math.max(2, Math.round(scaleOf(f) / 580));
export const sizeLineFontSize = (f: { readonly width: number; readonly height: number }) =>
  Math.max(14, Math.min(Math.max(14, Math.round(Math.min(f.width, f.height) * 0.08)), Math.round(scaleOf(f) / 50)));
export const isSizeLineVisible = (doc: Document, p: ShapeWithWords) => layerHasVisibleAncestry(doc, p.shape) && layerHasVisibleAncestry(doc, p.text);
export const isSizeLineLocked = (doc: Pick<Document, 'layers'>, p: ShapeWithWords) => layerHasLockedAncestry(doc, p.shape) || layerHasLockedAncestry(doc, p.text);
export function lineNormal(a: Point, b: Point): Point { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l }; }
export function readableAngle(a: Point, b: Point): number { const r = Math.atan2(b.y - a.y, b.x - a.x); return r > Math.PI / 2 ? r - Math.PI : r <= -Math.PI / 2 ? r + Math.PI : r; }

export function readSizeLine(pair: ShapeWithWords): LiveSizeLine | null {
  const shapes = pair.shape.vector?.shapes, shaft = shapes?.find((s) => s.id.startsWith(SIZE_SHAFT_PREFIX));
  const marks = shapes?.find((s) => s.id.startsWith(MARKS)), plate = shapes?.find((s) => s.id.startsWith(PLATE));
  const pt = (s: VectorShape | undefined, i: number, sp = 0) => { const a = s?.path.subpaths[sp]?.anchors[i]; return a ? trySourceToDocumentPoint(pair.shape, a) : null; };
  const isArrows = Boolean(marks?.fill.enabled);
  const dimStart = (isArrows ? pt(marks, 0, 0) : null) ?? pt(shaft, 0), dimEnd = (isArrows ? pt(marks, 0, 1) : null) ?? pt(shaft, 1);
  if (!shaft || !dimStart || !dimEnd) return null;
  const n = lineNormal(dimStart, dimEnd), extStart = pt(shapes!.find((s) => s.id.startsWith(EXT)), 0);
  const dx = extStart ? dimStart.x - extStart.x : 0, dy = extStart ? dimStart.y - extStart.y : 0, d = Math.hypot(dx, dy);
  const standoff = d >= 0.5 ? (dx * n.x + dy * n.y >= 0 ? 1 : -1) * (d <= shaft.stroke.width * 6.5 ? d / 0.65 : d + shaft.stroke.width * 3.5) : 0;
  const pA = pt(plate, 0), pB = pt(plate, 1), mid = { x: (dimStart.x + dimEnd.x) / 2, y: (dimStart.y + dimEnd.y) / 2 };
  return {
    pair, dimStart, dimEnd, standoff, label: pair.text.text?.content ?? '',
    measureStart: { x: dimStart.x - n.x * standoff, y: dimStart.y - n.y * standoff },
    measureEnd: { x: dimEnd.x - n.x * standoff, y: dimEnd.y - n.y * standoff },
    style: { ends: isArrows ? 'arrows' : marks && marks.stroke.width > shaft.stroke.width * 2 ? 'dots' : 'bars', ink: shaft.stroke.color.toLowerCase() === '#ffffff' ? 'light' : 'dark' },
    labelPill: plate && pA && pB ? { a: pA, b: pB, radius: Math.max(8, plate.stroke.width / 2) } : { a: mid, b: mid, radius: 18 },
  };
}

export function findSizeLines(doc: Document, opts?: { readonly visibleOnly?: boolean; readonly unlockedOnly?: boolean }): LiveSizeLine[] {
  return doc.layers.flatMap((layer) => {
    const pair = layer.vector && isSizeLineShape(layer) ? shapeWithWords(doc, layer) : null;
    if (!pair || (opts?.visibleOnly && !isSizeLineVisible(doc, pair)) || (opts?.unlockedOnly && isSizeLineLocked(doc, pair))) return [];
    const live = readSizeLine(pair);
    return live ? [live] : [];
  });
}

/** Keeps an offset end handle locked to the pointer through rotations and flips standoff sign when reversed past `fixed`. */
export function solveLiveEndDrag(fixed: Point, end: 'start' | 'end', target: Point, prevStart: Point, prevEnd: Point, prevS: number) {
  if (Math.abs(prevS) < 0.5) return { point: target, standoff: prevS };
  const pn = lineNormal(prevStart, prevEnd), ps = Math.sign(prevS), dx = target.x - fixed.x, dy = target.y - fixed.y, dist = Math.hypot(dx, dy), absS = Math.abs(prevS);
  if (dist <= absS + 2) return { point: { x: target.x - pn.x * prevS, y: target.y - pn.y * prevS }, standoff: prevS };
  const len = Math.sqrt(dist * dist - absS * absS), alpha = Math.atan2(dy, dx);
  const solve = (standoff: number) => {
    const phi = alpha - Math.atan2(end === 'end' ? standoff : -standoff, len);
    const point = { x: fixed.x + len * Math.cos(phi), y: fixed.y + len * Math.sin(phi) };
    const n = lineNormal(end === 'end' ? fixed : point, end === 'end' ? point : fixed);
    return { point, standoff, align: (n.x * Math.sign(standoff)) * (pn.x * ps) + (n.y * Math.sign(standoff)) * (pn.y * ps) };
  };
  const a = solve(prevS), b = solve(-prevS);
  return b.align > a.align ? { point: b.point, standoff: b.standoff } : { point: a.point, standoff: a.standoff };
}

export function chooseStandoff(
  frame: { readonly width: number; readonly height: number }, start: Point, end: Point,
  existing: readonly Pick<LiveSizeLine, 'measureStart' | 'measureEnd' | 'dimStart' | 'dimEnd'>[],
): number {
  if (Math.hypot(end.x - start.x, end.y - start.y) < 4) return 0;
  const n = lineNormal(start, end), fs = sizeLineFontSize(frame);
  const base = Math.max(22, Math.round(Math.min(frame.width, frame.height) * 0.036)), step = Math.max(28, Math.round(fs * 1.95)), margin = Math.max(16, Math.round(fs * 1.05));
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const ref = existing.length
    ? { x: existing.reduce((s, l) => s + (l.measureStart.x + l.measureEnd.x) / 2, 0) / existing.length, y: existing.reduce((s, l) => s + (l.measureStart.y + l.measureEnd.y) / 2, 0) / existing.length }
    : { x: frame.width / 2, y: frame.height / 2 };
  const dot = (mid.x - ref.x) * n.x + (mid.y - ref.y) * n.y;
  const dir = Math.abs(dot) > Math.min(frame.width, frame.height) * 0.04 ? (dot >= 0 ? 1 : -1) : Math.abs(n.y) >= Math.abs(n.x) ? (n.y >= 0 ? 1 : -1) : (n.x >= 0 ? 1 : -1);
  const cands = [0, 1, 2, 3, 4].map((k) => dir * (base + k * step)).concat([0, 1, 2, 3].map((k) => -dir * (base + k * step)));
  const endsAt = (o: number) => [{ x: start.x + n.x * o, y: start.y + n.y * o }, { x: end.x + n.x * o, y: end.y + n.y * o }] as const;
  const fits = (o: number) => endsAt(o).every((p) => p.x >= margin && p.x <= frame.width - margin && p.y >= margin && p.y <= frame.height - margin);
  const clear = (o: number) => {
    const [ds, de] = endsAt(o), dm = { x: (ds.x + de.x) / 2, y: (ds.y + de.y) / 2 };
    return existing.every((e) => Math.hypot(dm.x - (e.dimStart.x + e.dimEnd.x) / 2, dm.y - (e.dimStart.y + e.dimEnd.y) / 2) >= fs * 2.4
      && Math.min(distanceToSegment(ds, e.dimStart, e.dimEnd), distanceToSegment(de, e.dimStart, e.dimEnd), distanceToSegment(dm, e.dimStart, e.dimEnd), distanceToSegment(e.dimStart, ds, de), distanceToSegment(e.dimEnd, ds, de)) >= step * 0.82);
  };
  return cands.find((o) => fits(o) && clear(o)) ?? cands.find(fits) ?? 0;
}

function planNumber(doc: Pick<Document, 'width' | 'height'>, label: string, center: Point, angle: number, ink: string, fontSize: number, base: Layer, custom?: Partial<TextContent>) {
  const start: TextContent = { ...createTextContent(doc.width, doc.height), ...custom, align: 'center', bold: false, color: ink, content: label, fontSize, fontWeight: 600, letterSpacing: 0, lineHeight: 1.1, overflow: 'visible', x: Math.round(center.x), y: Math.round(center.y) };
  const b = measureTextInkBounds(start, 0), caps = measureTextInkBounds({ ...start, content: 'H' }, 0);
  const vMid = caps ? (caps.top + caps.bottom) / 2 : b ? (b.top + b.bottom) / 2 : center.y;
  const text = b ? { ...start, x: start.x + center.x - (b.left + b.right) / 2, y: start.y + center.y - vMid } : start;
  const flat = planNewPointTextLayerV1({ ...base, name: label, offset: { x: 0, y: 0 }, size: { w: doc.width, h: doc.height }, sourceSize: { w: doc.width, h: doc.height }, rotation: 0, quad: undefined, text });
  const { w, h } = flat.size, mid = rotatePointAround({ x: flat.offset.x + w / 2, y: flat.offset.y + h / 2 }, center, angle);
  return { layer: angle === 0 ? flat : { ...flat, rotation: angle, offset: { x: mid.x - w / 2, y: mid.y - h / 2 } }, inkWidth: b ? b.right - b.left : fontSize * label.length * 0.6 };
}

function buildParts(doc: Document, start: Point, end: Point, standoff: number, label: string, style: SizeLineStyle, fontSize: number, baseText: Layer, custom?: Partial<TextContent>): { vector: VectorContent; text: Layer } | null {
  const n = lineNormal(start, end), ds = { x: start.x + n.x * standoff, y: start.y + n.y * standoff }, de = { x: end.x + n.x * standoff, y: end.y + n.y * standoff };
  const len = Math.hypot(de.x - ds.x, de.y - ds.y);
  if (len < 2 || !label.trim()) return null;
  const w = sizeLineWidth(doc), ink = style.ink === 'dark' ? '#141414' : '#ffffff', ground = style.ink === 'dark' ? '#ffffff' : '#141414';
  const { inkWidth } = planNumber(doc, label, { x: 0, y: 0 }, 0, ink, fontSize, baseText, custom);
  const angle = readableAngle(ds, de), pH = fontSize * 1.56, pW = Math.max(pH, inkWidth + fontSize * 1.35), pHalf = Math.max(0, pW - pH) / 2;
  const mid = { x: (ds.x + de.x) / 2, y: (ds.y + de.y) / 2 }, out = standoff !== 0 ? Math.sign(standoff) : (n.y >= 0 ? 1 : -1);
  const lc = len < pW + w * 8 ? { x: mid.x + n.x * out * pH * 0.78, y: mid.y + n.y * out * pH * 0.78 } : mid;
  const ax = Math.cos(angle) * pHalf, ay = Math.sin(angle) * pHalf, ux = (de.x - ds.x) / len, uy = (de.y - ds.y) / len;
  const str = (color: string, alpha: number, width: number) => ({ color, alpha, width, enabled: true, align: 'center' as const, cap: 'round' as const, join: 'round' as const });
  const noFill = { color: ground, alpha: 0, enabled: false }, noStroke = { color: ground, alpha: 0, width: 0, enabled: false };
  const shapes: VectorShape[] = [];
  if (Math.abs(standoff) >= 4) {
    const sign = Math.sign(standoff), gap = Math.min(Math.abs(standoff) * 0.35, w * 3.5), ew = Math.max(1.25, w * 0.72);
    const ext = [start, end].map((at) => sub(false, { x: at.x + n.x * sign * gap, y: at.y + n.y * sign * gap }, { x: at.x + n.x * (standoff + sign * w * 2.4), y: at.y + n.y * (standoff + sign * w * 2.4) }));
    shapes.push({ id: createId('size-halo-ext'), path: { subpaths: ext }, fill: noFill, stroke: str(ground, 0.65, ew + w * 1.4) }, { id: createId(EXT.slice(0, -1)), path: { subpaths: ext }, fill: noFill, stroke: str(ink, 0.85, ew) });
  }
  const inset = style.ends === 'arrows' ? Math.min(w * 2.2, len * 0.25) : 0;
  const tri = (tip: Point, ix: number, iy: number, pad: number) => {
    const hl = Math.min(w * 4.4, len * 0.35), hh = hl * 0.48 + pad * 0.85, bx = tip.x + ix * (hl + pad * 0.7), by = tip.y + iy * (hl + pad * 0.7);
    return sub(true, { x: tip.x - ix * pad, y: tip.y - iy * pad }, { x: bx - uy * hh, y: by + ux * hh }, { x: bx + uy * hh, y: by - ux * hh });
  };
  const marks = style.ends === 'bars'
    ? [ds, de].map((at) => sub(false, { x: at.x - n.x * w * 3.8, y: at.y - n.y * w * 3.8 }, { x: at.x + n.x * w * 3.8, y: at.y + n.y * w * 3.8 }))
    : style.ends === 'dots' ? [ds, de].map((at) => sub(false, at, { x: at.x + ux * w * 0.05, y: at.y + uy * w * 0.05 })) : [tri(ds, ux, uy, 0), tri(de, -ux, -uy, 0)];
  const arrowPad = Math.max(1.2, w * 0.65);
  const plate = sub(false, { x: lc.x - ax, y: lc.y - ay }, { x: lc.x + ax + (pHalf === 0 ? 0.01 : 0), y: lc.y + ay });
  const shaftSpan = sub(false, { x: ds.x + ux * inset, y: ds.y + uy * inset }, { x: de.x - ux * inset, y: de.y - uy * inset });
  shapes.push(
    { id: createId('size-halo-shaft'), path: { subpaths: [shaftSpan] }, fill: noFill, stroke: str(ground, 0.78, w * 2.5) },
    style.ends === 'arrows'
      ? { id: createId('size-halo-marks'), path: { subpaths: [tri(ds, ux, uy, arrowPad), tri(de, -ux, -uy, arrowPad)] }, fill: { color: ground, alpha: 0.78, enabled: true }, stroke: noStroke }
      : { id: createId('size-halo-marks'), path: { subpaths: marks }, fill: noFill, stroke: str(ground, 0.78, style.ends === 'dots' ? w * 5.2 : w * 2.5) },
    { id: createId(SIZE_SHAFT_PREFIX.slice(0, -1)), path: { subpaths: [shaftSpan] }, fill: noFill, stroke: str(ink, 1, w) },
    style.ends === 'arrows'
      ? { id: createId(MARKS.slice(0, -1)), path: { subpaths: marks }, fill: { color: ink, alpha: 1, enabled: true }, stroke: noStroke }
      : { id: createId(MARKS.slice(0, -1)), path: { subpaths: marks }, fill: noFill, stroke: str(ink, 1, style.ends === 'dots' ? w * 3.6 : w) },
    { id: createId('size-halo-plate'), path: { subpaths: [plate] }, fill: noFill, stroke: str(ink, 0.16, pH + Math.max(2, w)) },
    { id: createId(PLATE.slice(0, -1)), path: { subpaths: [plate] }, fill: noFill, stroke: str(ground, 1, pH) },
  );
  const vector = validateVectorContent({ shapes });
  return vector ? { vector, text: planNumber(doc, label, lc, angle, ink, fontSize, baseText, custom).layer } : null;
}

export function makeSizeLine(doc: Document, start: Point, end: Point, label: string, style: SizeLineStyle, maxTextureSize: number, opts?: { readonly standoff?: number }): ShapeWithWords | null {
  const standoff = opts?.standoff ?? chooseStandoff(doc, start, end, findSizeLines(doc, { visibleOnly: true }));
  const size = { width: doc.width, height: doc.height }, group = createGroupLayer({ ...size, name: layerName(doc, 'Size') });
  const built = buildParts(doc, start, end, standoff, label, style, sizeLineFontSize(doc), createRasterLayer({ ...size, name: label, parentId: group.id }));
  return built ? { group, shape: planNewShapeLayer(createRasterLayer({ ...size, name: 'Size line', parentId: group.id }), built.vector, maxTextureSize), text: built.text } : null;
}

export function rebuildSizeLine(
  doc: Document, live: LiveSizeLine,
  next: { readonly measureStart?: Point; readonly measureEnd?: Point; readonly standoff?: number; readonly label?: string; readonly style?: SizeLineStyle; readonly textContent?: TextContent },
  maxTextureSize: number,
): RebuiltSizeLine | null {
  const srcText = next.textContent ?? live.pair.text.text;
  const custom = srcText ? { fontFamily: srcText.fontFamily, italic: srcText.italic, underline: srcText.underline } : undefined;
  const built = buildParts(doc, next.measureStart ?? live.measureStart, next.measureEnd ?? live.measureEnd, next.standoff ?? live.standoff,
    (next.label ?? next.textContent?.content ?? live.label).trim(), next.style ?? live.style, next.textContent?.fontSize ?? live.pair.text.text?.fontSize ?? sizeLineFontSize(doc), live.pair.text, custom);
  const local = built && validateVectorContent({
    shapes: built.vector.shapes.map((s) => ({ ...s, path: { subpaths: s.path.subpaths.map((sp) => ({ ...sp, anchors: sp.anchors.map((a) => tryDocumentToSourcePoint(live.pair.shape, a) ?? a) })) } })),
  });
  if (!built || !local) return null;
  const growth = growShapeLayer(live.pair.shape, local, doc, maxTextureSize);
  return { shape: growth?.layer ?? { ...live.pair.shape, vector: local }, text: built.text, growth };
}

export function refitSizeLineForWords(pair: ShapeWithWords, nextText: TextContent, doc: Document, maxTextureSize: number): RebuiltSizeLine | null {
  const live = readSizeLine(pair);
  return live && nextText.content.trim() ? rebuildSizeLine(doc, live, { label: nextText.content, textContent: nextText }, maxTextureSize) : null;
}
