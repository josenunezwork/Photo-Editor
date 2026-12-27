/**
 * Moving, sizing, turning and bending a layer by the box around its artwork
 * (`layerContentBounds`), written back to the layer's own stored geometry.
 *
 * Each function answers exactly as its `layerQuad` sibling when the artwork
 * fills the layer's frame, so an ordinary photo keeps the arithmetic it had.
 */
import { applyHomography, homographyFromRect, isRenderableQuad } from '@/lib/homography';
import type { Layer } from '@/model/Layer';
import type { Point, Size } from '@/model/types';

import { layerContentBounds, layerContentCorners, layerContentSourceBox, type ContentBox } from './layerContentBounds';
import {
  layerMovedToOffset,
  layerMovedToPosition,
  layerQuadFittedTo,
  layerRotatedTo,
  layerSizedTo,
  layerTransformPosition,
  layerTransformSize,
  layerVisibleBoxSize,
  quadTransform,
} from './layerQuad';
import { layerDocumentCorners, layerRotationCenter, rotatePointAround, sourceToLayerPoint } from './layerTransform';

type Corners = readonly [Point, Point, Point, Point];

/** The artwork's box in displayed layer pixels, or null when it fills the layer's frame. */
function displayBox(layer: Layer): ContentBox | null {
  const box = layerContentSourceBox(layer);
  if (!box) return null;
  const start = sourceToLayerPoint(layer, box);
  const end = sourceToLayerPoint(layer, { x: box.x + box.w, y: box.y + box.h });
  return { x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y };
}

function centerOf(corners: Corners): Point {
  return {
    x: (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4,
    y: (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4,
  };
}

/** The artwork's own unturned box about its own centre: the layer's offset and size, but for the artwork. */
export function layerContentFrame(layer: Layer): { offset: Point; size: Size } {
  const box = displayBox(layer);
  if (!box) return { offset: layer.offset, size: layer.size };
  const center = rotatePointAround(
    { x: layer.offset.x + box.x + box.w / 2, y: layer.offset.y + box.y + box.h / 2 }, layerRotationCenter(layer), layer.rotation,
  );
  return { offset: { x: center.x - box.w / 2, y: center.y - box.h / 2 }, size: { w: box.w, h: box.h } };
}

/** The layer placed so its artwork's own box (`layerContentFrame`) becomes `frame`. For a layer without a quad. */
export function layerWithContentFrame(layer: Layer, frame: { offset: Point; size: Size }): Layer {
  const box = displayBox(layer);
  if (!box) return { ...layer, offset: frame.offset, size: frame.size };
  const scale = { x: frame.size.w / box.w, y: frame.size.h / box.h };
  const size = { w: layer.size.w * scale.x, h: layer.size.h * scale.y };
  const artwork = { x: frame.offset.x + frame.size.w / 2, y: frame.offset.y + frame.size.h / 2 };
  const center = rotatePointAround({
    x: artwork.x + (layer.size.w / 2 - box.x - box.w / 2) * scale.x,
    y: artwork.y + (layer.size.h / 2 - box.y - box.h / 2) * scale.y,
  }, artwork, layer.rotation);
  return { ...layer, offset: { x: center.x - size.w / 2, y: center.y - size.h / 2 }, size };
}

/**
 * The layer bent so its artwork's corners land on `corners`, or null when the
 * layer's own frame, which reaches further, could not be drawn that way.
 */
export function layerWithContentCorners(layer: Layer, corners: Corners): Layer | null {
  const box = displayBox(layer);
  if (!box) return isRenderableQuad(corners) ? { ...layer, quad: { corners: [corners[0], corners[1], corners[2], corners[3]] } } : null;
  const [tl, tr, br, bl] = corners;
  const flat = Math.hypot(tl.x + br.x - tr.x - bl.x, tl.y + br.y - tr.y - bl.y) < 1e-7;
  const bent = flat ? null : homographyFromRect(box.w, box.h, corners);
  if (!flat && !bent) return null;
  const before = layerDocumentCorners(layer);
  const own = ([[0, 0], [layer.size.w, 0], [layer.size.w, layer.size.h], [0, layer.size.h]] as const).map(([x, y], index) => {
    const point = { x: x - box.x, y: y - box.y };
    const mapped = bent ? applyHomography(bent, point) : {
      x: tl.x + point.x / box.w * (tr.x - tl.x) + point.y / box.h * (bl.x - tl.x),
      y: tl.y + point.x / box.w * (tr.y - tl.y) + point.y / box.h * (bl.y - tl.y),
    };
    // A corner put back where it was is the same corner, so a cancelled drag records no step.
    const old = before[index]!;
    return mapped && Math.hypot(mapped.x - old.x, mapped.y - old.y) < 1e-7 ? old : mapped;
  });
  if (!isRenderableQuad(own)) return null;
  const next = { ...layer, quad: { corners: [own[0], own[1], own[2], own[3]] as [Point, Point, Point, Point] } };
  return quadTransform(next) ? next : null;
}

/** The left and top edges of what a person sees of the layer: the X and Y fields. */
export function layerContentPosition(layer: Layer): Point {
  if (!layerContentSourceBox(layer)) return layerTransformPosition(layer);
  const { x, y } = layerContentBounds(layer);
  return { x, y };
}

/** The artwork's width and height along its own sides: the W and H fields. */
export function layerContentSize(layer: Layer): Size {
  if (!layerContentSourceBox(layer)) return layerTransformSize(layer);
  return quadTransform(layer)
    ? layerTransformSize({ size: layer.size, quad: { corners: layerContentCorners(layer) } })
    : layerContentFrame(layer).size;
}

/** The size of the upright box `layerContentPosition` anchors. */
export function layerContentVisibleSize(layer: Layer): Size {
  if (!layerContentSourceBox(layer)) return layerVisibleBoxSize(layer);
  const { w, h } = layerContentBounds(layer);
  return { w, h };
}

/** Moves one axis so the artwork's edge lands on `value`; an upright layer lands on a whole pixel. */
export function layerContentMovedTo(layer: Layer, axis: keyof Point, value: number): Layer {
  if (!layerContentSourceBox(layer)) return layerMovedToPosition(layer, axis, value);
  const upright = !quadTransform(layer) && Math.abs(layer.rotation) <= 1e-12;
  const delta = (upright ? Math.round(value) : value) - layerContentPosition(layer)[axis];
  return Math.abs(delta) < 1e-9 ? layer : layerMovedToOffset(layer, { ...layer.offset, [axis]: layer.offset[axis] + delta });
}

/** Gives the artwork its W and H and leaves its X and Y, the edges a person sees, where they were, however it is turned or bent. */
export function layerContentSizedTo(layer: Layer, size: Size): Layer {
  const sized = layerContentStretchedTo(layer, size);
  if (sized === layer) return layer;
  const from = layerContentPosition(layer), to = layerContentPosition(sized);
  const dx = from.x - to.x, dy = from.y - to.y;
  return Math.hypot(dx, dy) < 1e-9 ? sized : layerMovedToOffset(sized, { x: sized.offset.x + dx, y: sized.offset.y + dy });
}

function layerContentStretchedTo(layer: Layer, size: Size): Layer {
  if (!layerContentSourceBox(layer)) return layerSizedTo(layer, size);
  if (!quadTransform(layer)) return layerWithContentFrame(layer, { offset: layerContentFrame(layer).offset, size });
  const sized = layerSizedTo({ ...layer, quad: { corners: layerContentCorners(layer) } }, size);
  return layerWithContentCorners(layer, sized.quad!.corners) ?? layer;
}

/** Turns the layer about the middle of its artwork, so a shape spins in place instead of swinging around the canvas. */
export function layerContentRotatedTo(layer: Layer, rotation: number): Layer {
  const turned = layerRotatedTo(layer, rotation);
  if (!layerContentSourceBox(layer)) return turned;
  const from = centerOf(layerContentCorners(layer)), to = centerOf(layerContentCorners(turned));
  // The mask turned with the layer above; this shift carries a linked mask along and leaves an unlinked one in place.
  return layerMovedToOffset(turned, { x: turned.offset.x + from.x - to.x, y: turned.offset.y + from.y - to.y });
}

/** Scales the layer evenly so its artwork fits inside `bounds`, or covers it, centred. Null when the frame rule applies. */
export function layerContentFittedTo(layer: Layer, bounds: ContentBox, fill: boolean): Layer | null {
  if (!layerContentSourceBox(layer) || !(bounds.w > 0) || !(bounds.h > 0)) return null;
  const seen = layerContentBounds(layer);
  const factor = (fill ? Math.max : Math.min)(bounds.w / seen.w, bounds.h / seen.h);
  if (!Number.isFinite(factor) || factor <= 0) return null;
  const left = bounds.x + (bounds.w - seen.w * factor) / 2, top = bounds.y + (bounds.h - seen.h * factor) / 2;
  const place = ({ x, y }: Point): Point => ({ x: left + (x - seen.x) * factor, y: top + (y - seen.y) * factor });
  if (Math.abs(factor - 1) < 1e-9 && Math.abs(left - seen.x) < 1e-6 && Math.abs(top - seen.y) < 1e-6) return layer;
  if (quadTransform(layer)) {
    const corners = layerDocumentCorners(layer).map(place);
    const xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return layerQuadFittedTo(layer, { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }, fill);
  }
  const center = place(layerRotationCenter(layer));
  const size = { w: layer.size.w * factor, h: layer.size.h * factor };
  return { ...layerMovedToOffset(layer, { x: center.x - size.w / 2, y: center.y - size.h / 2 }), size };
}

/** An angle is accepted modulo 360 and shown in (-180, 180], so 400 reads 40. */
export function normalizedDegrees(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  const turned = ((degrees % 360) + 360) % 360;
  const value = turned > 180 ? turned - 360 : turned;
  return Math.abs(value) < 1e-9 ? 0 : value;
}

/** Smallest `axis` size that keeps the other side at least 1 px when proportions stay linked. */
export function linkedLayerAxisMin(size: Size, axis: keyof Size): number {
  const other: keyof Size = axis === 'w' ? 'h' : 'w';
  return size[other] > 0 ? Math.max(1, size[axis] / size[other]) : 1;
}

/** Proportional `{ w, h }` when `axis` is set to `value`, or null when `value` would push the other side below 1 px. */
export function proportionalLayerSize(size: Size, axis: keyof Size, value: number): Size | null {
  if (!(size.w > 0) || !(size.h > 0) || !Number.isFinite(value) || value < linkedLayerAxisMin(size, axis)) return null;
  const other: keyof Size = axis === 'w' ? 'h' : 'w';
  // Multiply before dividing and floor at 1 so a value right on linkedLayerAxisMin never underflows to 0.9999999999999999.
  const companion = Math.max(1, size[other] * value / size[axis]);
  return axis === 'w' ? { w: value, h: companion } : { w: companion, h: value };
}
