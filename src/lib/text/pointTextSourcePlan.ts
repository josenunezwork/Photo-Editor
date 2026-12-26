import { layerUnitMap, rebaseAdjustmentAreas } from '@/model/AdjustmentArea';
import { layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { rotatePointAround } from '@/lib/layer/layerTransform';
import { measureTextInkBounds } from './text';
import { fittedTextFontSize, fittedTextFontSizeForBounds } from './textSelection';

/** Ink bounds use the current source's local coordinate system. */
export interface PointTextInkBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export type PointTextSourcePlan =
  | Readonly<{ kind: 'legacy-source'; layer: Layer }>
  | Readonly<{ kind: 'fit'; layer: Layer }>
  | Readonly<{ kind: 'resize'; layer: Layer }>
  | Readonly<{ kind: 'refused'; reason: 'invalid-ink' | 'invalid-size' }>;

/**
 * Unsupported existing text keeps its established source-sized raster path.
 * Layer Styles do not exclude growth: they render from the composited layer's
 * visible pixels in document space, so a larger source only gives them more ink.
 */
export function pointTextGrowthEligibleV1(layer: Layer, hasClippedDependents: boolean): boolean {
  return layer.type === 'raster' && !layer.hasMask && !layer.clipToBelow && !hasClippedDependents
    && !layer.quad && Number.isFinite(layer.rotation) && [layer.size.w, layer.size.h].every(axis => Number.isFinite(axis) && axis > 0)
    && !layer.effects.some(effect => effect.enabled)
    && !layer.smartObject && !layer.vector;
}

/** How large a box may become: a layer that grows with its text takes one as large as the photo, any other its own size. */
export function textBoxRoomV1(layer: Layer, layers: readonly Layer[], photo: Readonly<{ width: number; height: number }>): Readonly<{ w: number; h: number }> {
  const size = layerSourceSize(layer);
  if (!layer.text || !pointTextGrowthEligibleV1(layer, pointTextHasClippedDependentsV1(layer, layers))) return size;
  return { w: Math.max(size.w, Math.ceil(photo.width * size.w / layer.size.w)), h: Math.max(size.h, Math.ceil(photo.height * size.h / layer.size.h)) };
}

/** Placement works directly in source pixels with only a document-space translation. */
export function pointTextPlacementEligibleV1(layer: Layer, hasClippedDependents: boolean): boolean {
  const size = layerSourceSize(layer);
  return layer.rotation === 0 && layer.size.w === size.w && layer.size.h === size.h
    && pointTextGrowthEligibleV1(layer, hasClippedDependents);
}

/**
 * The layer as large as its words need, also once they are smaller again. The supplied bounds must include the renderer's
 * antialiasing fringe, and the text's box. `keepsCorner` is for a typed X or Y, which counts from the layer's corner.
 */
export function planPointTextSourceV1(
  layer: Layer,
  text: TextContent,
  ink: PointTextInkBounds | null,
  hasClippedDependents: boolean,
  keepsCorner = false,
): PointTextSourcePlan {
  const size = layerSourceSize(layer);
  if (!pointTextGrowthEligibleV1(layer, hasClippedDependents)) return { kind: 'legacy-source', layer: { ...layer, text } };
  if (!ink) return { kind: 'refused', reason: 'invalid-ink' };
  if (![ink.left, ink.top, ink.right, ink.bottom, text.x, text.y].every(Number.isFinite)
    || ink.right < ink.left || ink.bottom < ink.top) return { kind: 'refused', reason: 'invalid-ink' };
  if (!Number.isSafeInteger(size.w) || !Number.isSafeInteger(size.h) || size.w < 1 || size.h < 1) {
    return { kind: 'refused', reason: 'invalid-size' };
  }
  // A box drawn by hand keeps the layer it has, to grow in.
  const onlyGrows = text.boxHeight !== undefined;
  const corner = onlyGrows || keepsCorner ? 0 : Infinity;
  const least = onlyGrows ? size : { w: 0, h: 0 };
  // The text anchor is independently editable and must remain inside the
  // source, including when whitespace or bearings put it beyond painted ink.
  const left = Math.min(corner, Math.floor(ink.left), Math.floor(text.x));
  const top = Math.min(corner, Math.floor(ink.top), Math.floor(text.y));
  const right = Math.max(least.w, Math.ceil(ink.right), Math.ceil(text.x) + 1);
  const bottom = Math.max(least.h, Math.ceil(ink.bottom), Math.ceil(text.y) + 1);
  if (left === 0 && top === 0 && right === size.w && bottom === size.h) {
    return { kind: 'fit', layer: { ...layer, text } };
  }
  const width = right - left;
  const height = bottom - top;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || !Number.isSafeInteger(width * height * 8)) return { kind: 'refused', reason: 'invalid-size' };
  const scaleX = layer.size.w / size.w;
  const scaleY = layer.size.h / size.h;
  const displaySize = { w: width * scaleX, h: height * scaleY };
  const leftDisplay = left * scaleX;
  const topDisplay = top * scaleY;
  let offset = { x: layer.offset.x + leftDisplay, y: layer.offset.y + topDisplay };
  if (layer.rotation !== 0) {
    // The renderer rotates around the display center. Rotate the center's
    // displacement so the words keep their place whether the layer grows or shrinks.
    const halfGrowth = { x: (displaySize.w - layer.size.w) / 2, y: (displaySize.h - layer.size.h) / 2 };
    const centerShift = rotatePointAround({ x: leftDisplay + halfGrowth.x, y: topDisplay + halfGrowth.y }, { x: 0, y: 0 }, layer.rotation);
    offset = { x: layer.offset.x + (centerShift.x - halfGrowth.x), y: layer.offset.y + (centerShift.y - halfGrowth.y) };
  }
  if (![displaySize.w, displaySize.h, offset.x, offset.y].every(Number.isFinite)) {
    return { kind: 'refused', reason: 'invalid-size' };
  }
  const resized: Layer = {
    ...layer,
    offset,
    size: displaySize,
    sourceSize: { w: width, h: height },
    text: { ...text, x: text.x - left, y: text.y - top },
  };
  // The words stay where they were while their pixel box changes, so an adjustment's area does too.
  return { kind: 'resize', layer: { ...resized, effects: rebaseAdjustmentAreas(layer.effects, layerUnitMap(layer, 0, 0), layerUnitMap(resized, 0, 0)) } };
}

/** Measures the same glyph and decoration commands as the source renderer; a box that hides what is outside it does so here. */
export function measurePointTextInkV1(text: TextContent, fringe = 1): PointTextInkBounds | null {
  const ink = measureTextInkBounds(text, fringe);
  const { boxHeight, boxWidth, overflow, x, y } = text;
  if (!ink || !boxWidth || !boxHeight || (overflow !== 'clip' && overflow !== 'auto-fit')) return ink;
  const within = (value: number, from: number, size: number) => Math.max(from, Math.min(from + size, value));
  return { left: within(ink.left, x, boxWidth), top: within(ink.top, y, boxHeight), right: within(ink.right, x, boxWidth), bottom: within(ink.bottom, y, boxHeight) };
}

/** What a layer must hold: the drawn letters, and the whole of a box, which may be wider than its words. */
export function measureTextPixelsV1(text: TextContent): PointTextInkBounds | null {
  const ink = measurePointTextInkV1(text);
  return ink && { ...ink, right: Math.max(ink.right, text.x + (text.boxWidth ?? 0)), bottom: Math.max(ink.bottom, text.y + (text.boxHeight ?? 0)) };
}

/** New text starts at its anchor instead of retaining a photo-sized transparent surround; a box drawn by hand keeps that, to grow in. */
export function planNewPointTextLayerV1(layer: Layer): Layer {
  if (!layer.text || layer.text.boxHeight !== undefined || !pointTextPlacementEligibleV1(layer, false)) return layer;
  const seed = { ...layer, size: { w: 1, h: 1 }, sourceSize: { w: 1, h: 1 },
    offset: { x: layer.offset.x + layer.text.x, y: layer.offset.y + layer.text.y },
    text: { ...layer.text, x: 0, y: 0 } };
  const plan = planPointTextLayerV1(seed, seed.text, [seed]);
  return plan.kind === 'resize' || plan.kind === 'fit' ? plan.layer : layer;
}

export function pointTextHasClippedDependentsV1(layer: Layer, layers: readonly Layer[]): boolean {
  return layers.some(candidate => candidate.clipToBelow && clippingBaseForLayer(layers, candidate.id)?.id === layer.id);
}

/** The candidate is measured only after the source is known to be eligible. */
export function planPointTextLayerV1(layer: Layer, text: TextContent, layers: readonly Layer[], keepsCorner = false): PointTextSourcePlan {
  const hasClippedDependents = pointTextHasClippedDependentsV1(layer, layers);
  if (!pointTextGrowthEligibleV1(layer, hasClippedDependents)) return { kind: 'legacy-source', layer: { ...layer, text } };
  return planPointTextSourceV1(layer, text, measureTextPixelsV1(text), hasClippedDependents, keepsCorner);
}

export type PointTextPlacementOperation = 'center-horizontal' | 'center-vertical' | 'center-both' | 'fit-width' | 'fit-bounds';

/** Calculates source-local coordinates from full measured ink and document-space targets. */
export function planPointTextPlacementV1(
  layer: Layer,
  target: Readonly<{ x: number; y: number; w: number; h: number }>,
  operation: PointTextPlacementOperation,
  minFontSize: number,
  maxFontSize: number,
  measure?: (text: TextContent) => PointTextInkBounds | null,
): TextContent | null {
  if (!layer.text) return null;
  const fit = operation === 'fit-width' || operation === 'fit-bounds';
  const measureInk = measure ?? ((text: TextContent) => measurePointTextInkV1(text, fit ? 1 : 0));
  const first = measureInk(layer.text);
  if (!first || ![first.left, first.top, first.right, first.bottom, target.x, target.y, target.w, target.h,
    layer.offset.x, layer.offset.y].every(Number.isFinite)) return null;
  const width = first.right - first.left;
  const height = first.bottom - first.top;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || target.w <= 0 || target.h <= 0) return null;
  if (fit && (!Number.isSafeInteger(minFontSize) || !Number.isSafeInteger(maxFontSize)
    || minFontSize < 1 || maxFontSize < minFontSize || maxFontSize - minFontSize > 4096
    || !Number.isFinite(layer.text.fontSize) || layer.text.fontSize <= 0)) return null;
  const proposedFontSize = operation === 'fit-width'
    ? fittedTextFontSize(layer.text.fontSize, width, target.w, minFontSize, maxFontSize)
    : operation === 'fit-bounds'
      ? fittedTextFontSizeForBounds(layer.text.fontSize, { x: first.left, y: first.top, w: width, h: height }, target, minFontSize, maxFontSize)
      : layer.text.fontSize;
  const own = layer.text;
  // A box gets as much larger as its letters, so its lines break where they did.
  const atSize = (fontSize: number): TextContent => ({ ...own, fontSize,
    ...(own.boxWidth === undefined ? {} : { boxWidth: Math.max(1, Math.ceil(own.boxWidth * fontSize / own.fontSize)) }),
    ...(own.boxHeight === undefined ? {} : { boxHeight: Math.max(1, Math.ceil(own.boxHeight * fontSize / own.fontSize)) }) });
  let sized = fit ? atSize(proposedFontSize) : own;
  let ink = fit ? measureInk(sized) : first;
  // Font hinting and integer rounding can make the proportional estimate too
  // large; only the measured candidate can establish that it fits.
  while (fit && ink && [ink.left, ink.top, ink.right, ink.bottom].every(Number.isFinite)
    && ink.right > ink.left && ink.bottom > ink.top
    && (ink.right - ink.left > target.w || (operation === 'fit-bounds' && ink.bottom - ink.top > target.h))
    && sized.fontSize > minFontSize) {
    sized = atSize(sized.fontSize - 1);
    ink = measureInk(sized);
  }
  if (!ink || ![ink.left, ink.top, ink.right, ink.bottom].every(Number.isFinite) || ink.right <= ink.left || ink.bottom <= ink.top
    || (fit && (ink.right - ink.left > target.w || (operation === 'fit-bounds' && ink.bottom - ink.top > target.h)))) return null;
  const targetX = target.x + target.w / 2 - layer.offset.x;
  const targetY = target.y + target.h / 2 - layer.offset.y;
  const x = operation === 'center-vertical' ? sized.x : sized.x + targetX - (ink.left + ink.right) / 2;
  const y = operation === 'center-horizontal' || operation === 'fit-width' ? sized.y : sized.y + targetY - (ink.top + ink.bottom) / 2;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (fit) {
    const dx = x - sized.x + layer.offset.x;
    const dy = y - sized.y + layer.offset.y;
    if (ink.left + dx < target.x || ink.right + dx > target.x + target.w
      || (operation === 'fit-bounds' && (ink.top + dy < target.y || ink.bottom + dy > target.y + target.h))) return null;
  }
  return { ...sized, x, y };
}

/**
 * An applied draft at the place it was dragged to. Click-made text is as big as its words, so moving or scaling it up or
 * left starts it before its own pixels, where an ordinary text update may not put it; the source plan then grows that way.
 */
export function pointTextAtDraftOriginV1(layer: Layer, layers: readonly Layer[], text: TextContent, draft: Partial<Pick<TextContent, 'x' | 'y'>>): TextContent {
  if (!layer.text || !pointTextGrowthEligibleV1(layer, pointTextHasClippedDependentsV1(layer, layers))) return text;
  const moved = (to: number | undefined, from: number, admitted: number) => (to !== undefined && to !== from && Number.isFinite(to) ? Math.round(to) : admitted);
  return { ...text, x: moved(draft.x, layer.text.x, text.x), y: moved(draft.y, layer.text.y, text.y) };
}
