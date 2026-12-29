/**
 * Free Transform for a group or several selected layers: which layers take part, the one frame drawn around them, and
 * where each lands when the frame is moved, sized, turned or mirrored. Pure model geometry; `state/layerSetTransform`
 * writes it to the document.
 */
import { invertHomography } from '@/lib/homography';
import { moveAddedLight } from '@/model/AddedLight';
import {
  composeHomography, layerUnitMap, rebaseAdjustmentAreas, remapAdjustmentAreas, UNIT_FLIP_HORIZONTAL, UNIT_FLIP_VERTICAL,
} from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';

import { layerContentBounds, unionBox, type ContentBox } from './layerContentBounds';
import { layerQuadFromCorners, quadTransform } from './layerQuad';
import { layerDocumentCorners, layerHasLockedAncestry, layerHasVisibleAncestry } from './layerTransform';

/** Top left, top right, bottom right, bottom left. */
export type FrameCorners = readonly [Point, Point, Point, Point];
type MirrorAxis = 'horizontal' | 'vertical';

/** x' = a·x + c·y + e, y' = b·x + d·y + f. Every edit of the frame is one of these, applied to every member alike. */
export interface LayerSetMap { a: number; b: number; c: number; d: number; e: number; f: number }

export function mapPoint(map: LayerSetMap, { x, y }: Point): Point {
  return { x: map.a * x + map.c * y + map.e, y: map.b * x + map.d * y + map.f };
}

/** The map's effect on a distance and direction, without its shift. */
function mapVector(map: LayerSetMap, { x, y }: Point): Point {
  return { x: map.a * x + map.c * y, y: map.b * x + map.d * y };
}

export function translationMap(dx: number, dy: number): LayerSetMap {
  return { a: 1, b: 0, c: 0, d: 1, e: dx, f: dy };
}

export function isTranslation({ a, b, c, d }: LayerSetMap): boolean {
  return a === 1 && b === 0 && c === 0 && d === 1;
}

/** The even scale factor when the map only sizes and shifts, else null. */
export function evenScaleOf({ a, b, c, d }: LayerSetMap): number | null {
  const slack = 1e-9 * Math.abs(a);
  return a > 0 && Math.abs(a - d) <= slack && Math.abs(b) <= slack && Math.abs(c) <= slack ? a : null;
}

export function frameCenter(frame: FrameCorners): Point {
  return { x: (frame[0].x + frame[2].x) / 2, y: (frame[0].y + frame[2].y) / 2 };
}

export function rotationMap(center: Point, angle: number): LayerSetMap {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return { a: cos, b: sin, c: -sin, d: cos, e: center.x - cos * center.x + sin * center.y, f: center.y - sin * center.x - cos * center.y };
}

export function mirrorMap(center: Point, axis: MirrorAxis): LayerSetMap {
  return axis === 'horizontal'
    ? { a: -1, b: 0, c: 0, d: 1, e: 2 * center.x, f: 0 }
    : { a: 1, b: 0, c: 0, d: -1, e: 0, f: 2 * center.y };
}

/** The map that carries one frame onto another. Null for a frame with no area. */
export function mapBetweenFrames(from: FrameCorners, to: FrameCorners): LayerSetMap | null {
  const ux = from[1].x - from[0].x, uy = from[1].y - from[0].y;
  const vx = from[3].x - from[0].x, vy = from[3].y - from[0].y;
  const det = ux * vy - uy * vx;
  if (!(Math.abs(det) > 1e-9)) return null;
  const px = to[1].x - to[0].x, py = to[1].y - to[0].y;
  const qx = to[3].x - to[0].x, qy = to[3].y - to[0].y;
  // A frame that kept its sides only moved: exact ones keep the members' own sizes and angles exact.
  if ([px - ux, py - uy, qx - vx, qy - vy].every((delta) => Math.abs(delta) < 1e-9)) return translationMap(to[0].x - from[0].x, to[0].y - from[0].y);
  const a = (px * vy - qx * uy) / det, c = (qx * ux - px * vx) / det;
  const b = (py * vy - qy * uy) / det, d = (qy * ux - py * vx) / det;
  return { a, b, c, d, e: to[0].x - a * from[0].x - c * from[0].y, f: to[0].y - b * from[0].x - d * from[0].y };
}

/** The map that gives the frame a new size along its own sides. X and Y, the edges of its box, stay where they were, or its middle does. */
export function frameSizeMap(frame: FrameCorners, w: number, h: number, stays: 'position' | 'middle' = 'position'): LayerSetMap | null {
  const size = frameSize(frame);
  const [tl, tr, , bl] = frame;
  const u = { x: (tr.x - tl.x) * w / size.w, y: (tr.y - tl.y) * w / size.w };
  const v = { x: (bl.x - tl.x) * h / size.h, y: (bl.y - tl.y) * h / size.h };
  const sized: FrameCorners = [tl, { x: tl.x + u.x, y: tl.y + u.y }, { x: tl.x + u.x + v.x, y: tl.y + u.y + v.y }, { x: tl.x + v.x, y: tl.y + v.y }];
  // X and Y show the edges of the whole frame, which a turned one moves as it grows from its corner.
  const fixed = stays === 'middle' ? frameCenter : framePosition;
  const from = fixed(frame), to = fixed(sized);
  const kept = ({ x, y }: Point): Point => ({ x: x + from.x - to.x, y: y + from.y - to.y });
  return mapBetweenFrames(frame, [kept(sized[0]), kept(sized[1]), kept(sized[2]), kept(sized[3])]);
}

export function frameSize(frame: FrameCorners): { w: number; h: number } {
  return { w: Math.hypot(frame[1].x - frame[0].x, frame[1].y - frame[0].y), h: Math.hypot(frame[3].x - frame[0].x, frame[3].y - frame[0].y) };
}

export function frameAngle(frame: FrameCorners): number {
  return Math.atan2(frame[1].y - frame[0].y, frame[1].x - frame[0].x);
}

/** The left and top edges of the box the frame covers: what X and Y show, as for one layer. */
export function framePosition(frame: FrameCorners): Point {
  return { x: Math.min(...frame.map(({ x }) => x)), y: Math.min(...frame.map(({ y }) => y)) };
}

const MIRRORED_ORDER = { horizontal: [1, 0, 3, 2], vertical: [3, 2, 1, 0] } as const;

/** Corners named again after a mirror, so the first is still the top left of the frame a person sees. */
function reordered(corners: readonly Point[], axis: MirrorAxis): FrameCorners {
  const [a, b, c, d] = MIRRORED_ORDER[axis];
  return [corners[a]!, corners[b]!, corners[c]!, corners[d]!];
}

export function mappedFrame(frame: FrameCorners, map: LayerSetMap, mirror?: MirrorAxis): FrameCorners {
  const corners = frame.map((corner) => mapPoint(map, corner));
  return mirror ? reordered(corners, mirror) : corners as unknown as FrameCorners;
}

// ── Members ─────────────────────────────────────────────────────────────────

export interface LayerSetTarget {
  /** One group, rather than several selected layers. */
  readonly group: boolean;
  /** The pixel, text and shape layers that move. */
  readonly members: readonly Layer[];
  /** Groups and adjustment layers whose linked mask lies on the canvas and goes along. */
  readonly masks: readonly Layer[];
  /** Groups and adjustment layers with a place on the canvas that goes along: an adjustment's area, or added lights. Some are in `masks` too. */
  readonly areas: readonly Layer[];
  readonly canvas: { readonly width: number; readonly height: number };
  /** Layers left where they are. */
  readonly locked: number;
  readonly hidden: number;
}

/**
 * What Free Transform holds now, when that is a group or two or more selected layers; null when it is one layer, which
 * keeps its own handles. `members` is empty when every layer in it is locked or hidden.
 */
export function layerSetTarget(document: Document | null, activeLayerId: string | null | undefined, selectedLayerIds: readonly string[] = []): LayerSetTarget | null {
  const active = document?.layers.find((layer) => layer.id === activeLayerId);
  if (!document || !active) return null;
  const several = selectedLayerIds.length > 1 && selectedLayerIds.includes(active.id);
  if (!several && active.type !== 'group') return null;
  const ids = new Set(several ? selectedLayerIds : [active.id]);
  const parents = new Map(document.layers.map((layer) => [layer.id, layer.parentId]));
  const within = (layer: Layer): boolean => {
    const seen = new Set<string>();
    for (let id: string | null | undefined = layer.id; id && !seen.has(id); id = parents.get(id)) {
      if (ids.has(id)) return true;
      seen.add(id);
    }
    return false;
  };
  const members: Layer[] = [], masks: Layer[] = [], areas: Layer[] = [];
  let locked = 0, hidden = 0;
  for (const layer of document.layers) {
    if (!within(layer)) continue;
    const isLocked = layerHasLockedAncestry(document, layer);
    const isHidden = !isLocked && !layerHasVisibleAncestry(document, layer);
    if (layer.type !== 'raster') {
      if (isLocked || isHidden) continue;
      if (layer.hasMask && layer.maskLinked !== false) masks.push(layer);
      if (keepsPlaces(layer)) areas.push(layer);
    } else if (isLocked) locked += 1;
    else if (isHidden) hidden += 1;
    else members.push(layer);
  }
  return { group: !several || document.layers.filter((layer) => ids.has(layer.id)).length === 1, members, masks, areas,
    canvas: { width: document.width, height: document.height }, locked, hidden };
}

// ── The frame ───────────────────────────────────────────────────────────────

interface TurnedFrame { readonly members: readonly Layer[]; readonly bounds: ContentBox; readonly corners: FrameCorners }

/**
 * A set that was turned keeps its turned frame, so its next stretch follows its own sides and Angle reads what was
 * turned. Nothing is stored in the document: the frame belongs to these exact layer objects, so Undo and Redo bring the
 * right one back and any other edit of a member drops it. A mirrored set keeps its frame too: a mirrored shape is measured
 * by its outline rather than whole pixels, and a second flip about that slightly different middle would not bring it back.
 */
const turnedFrames = new WeakMap<Layer, TurnedFrame>();

function setBounds(members: readonly Layer[]): ContentBox | null {
  return unionBox(members.map(layerContentBounds));
}

export function rememberLayerSetFrame(members: readonly Layer[], corners: FrameCorners, mirrored = false): void {
  const bounds = setBounds(members);
  if (!members[0] || !bounds) return;
  if (!mirrored && Math.abs(frameAngle(corners)) < 1e-9) turnedFrames.delete(members[0]);
  else turnedFrames.set(members[0], { members, bounds, corners });
}

/** The frame around every member's artwork. Null when nothing can move. */
export function layerSetFrame({ members }: LayerSetTarget): FrameCorners | null {
  const bounds = setBounds(members);
  if (!members[0] || !bounds || !(bounds.w > 0) || !(bounds.h > 0)) return null;
  const turned = turnedFrames.get(members[0]);
  // Painting changes a layer's artwork but not its layer object, so the box is compared too.
  if (turned && turned.members.length === members.length && turned.members.every((layer, index) => layer === members[index])
    && (['x', 'y', 'w', 'h'] as const).every((key) => Math.abs(turned.bounds[key] - bounds[key]) < 1e-6)) return turned.corners;
  const { x, y, w, h } = bounds;
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

// ── Where a member lands ────────────────────────────────────────────────────

/** Trig leaves 200.00000000000003; a layer back at a whole pixel should be drawn as one. */
function tidy(value: number): number {
  const whole = Math.round(value);
  return Math.abs(value - whole) < 1e-7 ? whole : value;
}

function wrappedAngle(angle: number): number {
  return angle - Math.ceil((angle - Math.PI) / (2 * Math.PI)) * 2 * Math.PI;
}

/** A linked mask's shift from its layer turns and scales with it; an unlinked mask stays where it is on the canvas. */
function movedMask(layer: Layer, map: LayerSetMap, from: Point, to: Point): Pick<Layer, 'maskProperties'> | null {
  if (!layer.hasMask) return null;
  const offset = layer.maskProperties?.offset ?? { x: 0, y: 0 };
  const next = layer.maskLinked === false ? { x: offset.x - (to.x - from.x), y: offset.y - (to.y - from.y) } : mapVector(map, offset);
  return next.x === offset.x && next.y === offset.y ? null : { maskProperties: { ...layer.maskProperties, offset: next } };
}

function centroid(corners: readonly Point[]): Point {
  return { x: corners.reduce((sum, { x }) => sum + x, 0) / 4, y: corners.reduce((sum, { y }) => sum + y, 0) / 4 };
}

/**
 * The layer after the map. It keeps an offset, size and angle whenever its sides are still square to each other, and
 * takes a quad only when they are not (stretched while turned, or mirrored without its pixels being mirrored).
 * `mirror` says the layer's own pixels are mirrored too. Null when it could not be drawn.
 */
export function mappedLayer(layer: Layer, map: LayerSetMap, mirror?: MirrorAxis): Layer | null {
  const before = layerDocumentCorners(layer);
  const from = centroid(before);
  if (isTranslation(map)) {
    if (map.e === 0 && map.f === 0) return layer;
    const shift = ({ x, y }: Point): Point => ({ x: x + map.e, y: y + map.f });
    const quad = layer.quad ? layerQuadFromCorners(layer.quad.corners.map(shift)) : null;
    return { ...layer, offset: shift(layer.offset), ...(quad ? { quad } : {}), ...movedMask(layer, map, from, shift(from)) };
  }
  const corners = mirror ? reordered(before.map((corner) => mapPoint(map, corner)), mirror) : before.map((corner) => mapPoint(map, corner));
  const [tl, tr, br, bl] = corners as unknown as FrameCorners;
  const u = { x: tr.x - tl.x, y: tr.y - tl.y }, v = { x: bl.x - tl.x, y: bl.y - tl.y };
  const w = Math.hypot(u.x, u.y), h = Math.hypot(v.x, v.y);
  const reach = Math.max(w, h);
  if (!(w > 0) || !(h > 0) || !Number.isFinite(reach)) return null;
  const mask = {
    ...movedMask(layer, map, from, centroid(corners)),
    ...(mirror ? { effects: remapAdjustmentAreas(layer.effects, mirror === 'horizontal' ? UNIT_FLIP_HORIZONTAL : UNIT_FLIP_VERTICAL) } : {}),
  };
  const square = Math.abs(u.x * v.x + u.y * v.y) <= 1e-7 * w * h && u.x * v.y - u.y * v.x > 0
    && Math.hypot(tl.x + br.x - tr.x - bl.x, tl.y + br.y - tr.y - bl.y) <= 1e-7 * reach;
  if (square) {
    const { quad: _quad, ...rest } = layer;
    const turn = wrappedAngle(Math.atan2(u.y, u.x) - layer.rotation);
    const size = { w: tidy(w), h: tidy(h) };
    const center = centroid(corners);
    const rotation = Math.abs(turn) < 1e-9 ? layer.rotation : layer.rotation + turn;
    return { ...rest, ...mask, size, offset: { x: tidy(center.x - size.w / 2), y: tidy(center.y - size.h / 2) },
      rotation: Math.abs(rotation) < 1e-9 ? 0 : rotation };
  }
  const quad = layerQuadFromCorners(corners);
  if (!quad) return null;
  // The quad draws the layer; the fields under it follow so a dropped quad falls back near where it was.
  const center = centroid(corners);
  const turn = map.a * map.d - map.b * map.c > 0 ? Math.atan2(map.b - map.c, map.a + map.d) : 0;
  const next = { ...layer, ...mask, quad, offset: { x: center.x - layer.size.w / 2, y: center.y - layer.size.h / 2 }, rotation: layer.rotation + turn };
  return quadTransform(next) ? next : null;
}

/**
 * A group's or adjustment layer's canvas mask during a drag. A shift is stored as it is by the Move tool. Anything else
 * draws through a quad that lives only in the preview: these layers never store one, so the commit writes the mask.
 */
export function mappedMaskLayer(layer: Layer, map: LayerSetMap): Layer | null {
  if (isTranslation(map)) return { ...layer, offset: { x: layer.offset.x + map.e, y: layer.offset.y + map.f } };
  const quad = layerQuadFromCorners(layerDocumentCorners(layer).map((corner) => mapPoint(map, corner)));
  const offset = layer.maskProperties?.offset;
  const next = quad && { ...layer, quad, ...(offset ? { maskProperties: { ...layer.maskProperties, offset: mapVector(map, offset) } } : {}) };
  return next && quadTransform(next) ? next : null;
}

/** The mask layer once its placement has been written into the mask itself. */
export function settledMaskLayer(layer: Layer): Layer {
  const { offset: _offset, ...properties } = layer.maskProperties ?? {};
  const { quad: _quad, ...rest } = layer;
  return { ...rest, offset: { x: 0, y: 0 }, rotation: 0, size: { ...layer.sourceSize },
    maskProperties: Object.keys(properties).length > 0 ? properties : undefined };
}

/** The adjustments of a group or an adjustment layer, with their areas where the map puts that part of the picture. */
export function mappedAreaEffects(layer: Layer, map: LayerSetMap, { width, height }: LayerSetTarget['canvas']): Layer['effects'] {
  const before = layerUnitMap(layer, width, height);
  // Rebasing takes where the unit square lies after the change; here the picture moved, so that is the way back.
  const back = invertHomography([map.a, map.c, map.e, map.b, map.d, map.f, 0, 0, 1]);
  return back ? rebaseAdjustmentAreas(layer.effects, before, composeHomography(back, before)) : layer.effects;
}

/** Whether a group or an adjustment layer keeps a place on the canvas: an area for an adjustment, or the lights of Add Light. */
const keepsPlaces = (layer: Layer): boolean => Boolean(layer.addedLight) || layer.effects.some((node) => node.area);

/** Those places where the map puts that part of the picture. */
export function mappedPlaces(layer: Layer, map: LayerSetMap, canvas: LayerSetTarget['canvas']): Pick<Layer, 'addedLight' | 'effects'> {
  const effects = mappedAreaEffects(layer, map, canvas), size = { w: canvas.width, h: canvas.height };
  return layer.addedLight ? { effects, addedLight: moveAddedLight(layer.addedLight, (point) => mapPoint(map, point), size, size) } : { effects };
}

/**
 * A group or adjustment layer that goes along with a picture. Every action that moves such a layer with its picture asks
 * here; a pixel layer comes back as it is, because its adjustments already move with its pixels.
 */
export function layerWithMappedAreas(layer: Layer, map: LayerSetMap, canvas: LayerSetTarget['canvas']): Layer {
  return layer.type === 'raster' || !keepsPlaces(layer) ? layer : { ...layer, ...mappedPlaces(layer, map, canvas) };
}

/** Every changed layer by id, or null when one of them could not be drawn, so the set never moves in part. */
export function mappedLayerSet(target: LayerSetTarget, map: LayerSetMap): ReadonlyMap<string, Layer> | null {
  const next = new Map<string, Layer>();
  for (const layer of target.members) {
    const mapped = mappedLayer(layer, map);
    if (!mapped) return null;
    next.set(layer.id, mapped);
  }
  for (const layer of target.masks) {
    const mapped = mappedMaskLayer(layer, map);
    if (!mapped) return null;
    next.set(layer.id, mapped);
  }
  for (const layer of target.areas) next.set(layer.id, { ...(next.get(layer.id) ?? layer), ...mappedPlaces(layer, map, target.canvas) });
  return next;
}
