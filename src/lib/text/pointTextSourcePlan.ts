import { layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { applyTextCanvasFont, canvasTextAlign, resolveTextEditingLayout } from './text';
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
  | Readonly<{ kind: 'grow'; layer: Layer }>
  | Readonly<{ kind: 'refused'; reason: 'invalid-ink' | 'invalid-size' }>;

/** Unsupported existing text keeps its established source-sized raster path. */
export function pointTextGrowthEligibleV1(layer: Layer, text: TextContent, hasClippedDependents: boolean): boolean {
  const size = layerSourceSize(layer);
  return layer.type === 'raster' && !layer.hasMask && !layer.clipToBelow && !hasClippedDependents
    && !layer.quad && layer.rotation === 0 && layer.size.w === size.w && layer.size.h === size.h
    && !layer.effects.some(effect => effect.enabled) && !layer.styles.some(style => style.enabled)
    && !layer.smartObject && !layer.vector && text.boxWidth === undefined && text.boxHeight === undefined
    && !text.content.includes('\n') && !text.runs?.length && !text.paragraphs?.length && text.letterSpacing === 0
    && (text.caps === undefined || text.caps === 'none') && (text.fontStretch === undefined || text.fontStretch === 100)
    && !text.underline && !text.strikethrough && (text.baselineShift ?? 0) === 0;
}

/** The supplied bounds must include the renderer's antialiasing fringe. */
export function planPointTextSourceV1(
  layer: Layer,
  text: TextContent,
  ink: PointTextInkBounds | null,
  hasClippedDependents: boolean,
): PointTextSourcePlan {
  const size = layerSourceSize(layer);
  if (!pointTextGrowthEligibleV1(layer, text, hasClippedDependents)) return { kind: 'legacy-source', layer: { ...layer, text } };
  if (!ink) return { kind: 'refused', reason: 'invalid-ink' };
  if (![ink.left, ink.top, ink.right, ink.bottom, text.x, text.y].every(Number.isFinite)
    || ink.right < ink.left || ink.bottom < ink.top) return { kind: 'refused', reason: 'invalid-ink' };
  if (!Number.isSafeInteger(size.w) || !Number.isSafeInteger(size.h) || size.w < 1 || size.h < 1) {
    return { kind: 'refused', reason: 'invalid-size' };
  }
  // The text anchor is independently editable and must remain inside the
  // source, including when whitespace or bearings put it beyond painted ink.
  const left = Math.min(0, Math.floor(ink.left), Math.floor(text.x));
  const top = Math.min(0, Math.floor(ink.top), Math.floor(text.y));
  const right = Math.max(size.w, Math.ceil(ink.right), Math.ceil(text.x) + 1);
  const bottom = Math.max(size.h, Math.ceil(ink.bottom), Math.ceil(text.y) + 1);
  if (left === 0 && top === 0 && right === size.w && bottom === size.h) {
    return { kind: 'fit', layer: { ...layer, text } };
  }
  const width = right - left;
  const height = bottom - top;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || !Number.isSafeInteger(width * height * 8)) return { kind: 'refused', reason: 'invalid-size' };
  return {
    kind: 'grow',
    layer: {
      ...layer,
      offset: { x: layer.offset.x + left, y: layer.offset.y + top },
      size: { w: width, h: height },
      sourceSize: { w: width, h: height },
      text: { ...text, x: text.x - left, y: text.y - top },
    },
  };
}

/** Measures the renderer's uniform, untracked point-text path without estimating font metrics. */
export function measurePointTextInkV1(text: TextContent, fringe = 1): PointTextInkBounds | null {
  if (text.boxWidth !== undefined || text.boxHeight !== undefined || text.runs?.length || text.paragraphs?.length
    || text.letterSpacing !== 0 || text.underline || text.strikethrough || (text.baselineShift ?? 0) !== 0) return null;
  if (typeof document === 'undefined') return null;
  try {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return null;
    context.textBaseline = 'alphabetic';
    const layout = resolveTextEditingLayout(text, context, style => applyTextCanvasFont(context, style));
    if (!layout.legacy) return null;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const line of layout.editingLines.slice(0, layout.maxLines)) {
      if (!line.text) continue;
      applyTextCanvasFont(context, line.fragments[0]!.style);
      context.textBaseline = 'top';
      context.textAlign = canvasTextAlign(line.align);
      const metrics = context.measureText(line.text);
      const values = [metrics.actualBoundingBoxLeft, metrics.actualBoundingBoxRight, metrics.actualBoundingBoxAscent, metrics.actualBoundingBoxDescent];
      if (!values.every(Number.isFinite)) return null;
      if (values.every(value => value === 0)) continue;
      const y = layout.anchorY + line.top;
      left = Math.min(left, line.anchorX - metrics.actualBoundingBoxLeft);
      right = Math.max(right, line.anchorX + metrics.actualBoundingBoxRight);
      top = Math.min(top, y - metrics.actualBoundingBoxAscent);
      bottom = Math.max(bottom, y + metrics.actualBoundingBoxDescent);
    }
    if (left === Infinity) return { left: 0, top: 0, right: 0, bottom: 0 };
    return { left: left - fringe, top: top - fringe, right: right + fringe, bottom: bottom + fringe };
  } catch {
    return null;
  }
}

export function pointTextHasClippedDependentsV1(layer: Layer, layers: readonly Layer[]): boolean {
  return layers.some(candidate => candidate.clipToBelow && clippingBaseForLayer(layers, candidate.id)?.id === layer.id);
}

/** The candidate is measured only after the source is known to be eligible. */
export function planPointTextLayerV1(layer: Layer, text: TextContent, layers: readonly Layer[]): PointTextSourcePlan {
  const hasClippedDependents = pointTextHasClippedDependentsV1(layer, layers);
  if (!pointTextGrowthEligibleV1(layer, text, hasClippedDependents)) return { kind: 'legacy-source', layer: { ...layer, text } };
  return planPointTextSourceV1(layer, text, measurePointTextInkV1(text), hasClippedDependents);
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
  let sized = fit ? { ...layer.text, fontSize: proposedFontSize } : layer.text;
  let ink = fit ? measureInk(sized) : first;
  // Font hinting and integer rounding can make the proportional estimate too
  // large; only the measured candidate can establish that it fits.
  while (fit && ink && [ink.left, ink.top, ink.right, ink.bottom].every(Number.isFinite)
    && ink.right > ink.left && ink.bottom > ink.top
    && (ink.right - ink.left > target.w || (operation === 'fit-bounds' && ink.bottom - ink.top > target.h))
    && sized.fontSize > minFontSize) {
    sized = { ...sized, fontSize: sized.fontSize - 1 };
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
