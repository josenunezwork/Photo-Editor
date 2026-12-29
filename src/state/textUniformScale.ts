import type { DocumentGeometryPlan } from '@/lib/document/documentGeometry';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import { textFontsAreThere } from '@/lib/text/fontPresence';
import { measureTextPixelsV1, pointTextGrowthEligibleV1 } from '@/lib/text/pointTextSourcePlan';
import { layerUnitMap, rebaseAdjustmentAreas } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import type { Point, Size } from '@/model/types';

import { scaleTextContentUniformly } from './textStateHelpers';

export interface UniformTextScalePlan {
  readonly quad: undefined;
  readonly offset: Point;
  readonly size: Size;
  readonly sourceSize: Size;
  readonly text: TextContent;
  readonly effects: Layer['effects'];
}

/** True when a planned text rescale would keep the exact same font size, box size, and offset as `layer`. */
export function isSameUniformTextPlan(layer: Layer, plan: UniformTextScalePlan): boolean {
  const source = layerSourceSize(layer);
  return layer.quad === undefined
    && layer.text !== undefined
    && plan.text.fontSize === layer.text.fontSize
    && plan.text.x === layer.text.x
    && plan.text.y === layer.text.y
    && plan.size.w === layer.size.w
    && plan.size.h === layer.size.h
    && plan.sourceSize.w === source.w
    && plan.sourceSize.h === source.h
    && Math.abs(plan.offset.x - layer.offset.x) < 1e-6
    && Math.abs(plan.offset.y - layer.offset.y) < 1e-6;
}

/**
 * The text set again at the scaled type size, so enlarged words stay sharp instead of stretching the pixels they were
 * drawn at. `nextOffset` is where the layer's own top-left corner lands. Null when this text can only be stretched.
 * `rendered` says a canvas draws the text, so its ink must be measurable and its fonts on this device: drawn in another
 * font, the words would change their look, and Undo would draw them so too.
 */
export function planUniformTextScale(
  layer: Layer,
  scale: number,
  nextOffset: Point,
  rendered: boolean,
  allowMasked = false,
): UniformTextScalePlan | null {
  if (!layer.text || layer.locked || layer.quad || (!allowMasked && layer.hasMask)) {
    return null;
  }
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(nextOffset.x) || !Number.isFinite(nextOffset.y)) {
    return null;
  }
  if (rendered && !textFontsAreThere(layer.text)) {
    return null;
  }
  const sourceSize = layerSourceSize(layer);
  if (sourceSize.w <= 0 || sourceSize.h <= 0 || layer.size.w <= 0 || layer.size.h <= 0) {
    return null;
  }
  const priorScaleX = layer.size.w / sourceSize.w;
  const priorScaleY = layer.size.h / sourceSize.h;
  if (!Number.isFinite(priorScaleX) || !Number.isFinite(priorScaleY) || Math.abs(priorScaleX - priorScaleY) > 1e-3) {
    return null;
  }
  const totalScale = scale * ((priorScaleX + priorScaleY) / 2);
  const scaledText = scaleTextContentUniformly(layer.text, totalScale);
  if (!scaledText) {
    return null;
  }

  const theta = Number.isFinite(layer.rotation) ? layer.rotation : 0;
  const ux = Math.cos(theta);
  const uy = Math.sin(theta);
  const vx = -uy;
  const vy = ux;
  const offsetFromTopLeft = (topLeft: Point, width: number, height: number): Point => ({
    x: topLeft.x + (width * 0.5) * ux + (height * 0.5) * vx - width * 0.5,
    y: topLeft.y + (width * 0.5) * uy + (height * 0.5) * vy - height * 0.5,
  });

  let nextW: number;
  let nextH: number;
  let nextText: TextContent;
  let nextLayerOffset: Point;
  if (pointTextGrowthEligibleV1(layer)) {
    const anchorDoc = {
      x: nextOffset.x + layer.text.x * totalScale * ux + layer.text.y * totalScale * vx,
      y: nextOffset.y + layer.text.x * totalScale * uy + layer.text.y * totalScale * vy,
    };
    const ink = measureTextPixelsV1({ ...scaledText, x: 0, y: 0 });
    if (ink && [ink.left, ink.top, ink.right, ink.bottom].every(Number.isFinite)
      && ink.right >= ink.left && ink.bottom >= ink.top) {
      const boxLeft = Math.min(0, Math.floor(ink.left));
      const boxTop = Math.min(0, Math.floor(ink.top));
      const boxRight = Math.max(1, Math.ceil(ink.right));
      const boxBottom = Math.max(1, Math.ceil(ink.bottom));
      nextW = boxRight - boxLeft;
      nextH = boxBottom - boxTop;
      nextText = { ...scaledText, x: -boxLeft, y: -boxTop };
      const topLeft = {
        x: anchorDoc.x + boxLeft * ux + boxTop * vx,
        y: anchorDoc.y + boxLeft * uy + boxTop * vy,
      };
      nextLayerOffset = offsetFromTopLeft(topLeft, nextW, nextH);
    } else if (rendered) {
      return null;
    } else {
      nextW = Math.max(1, Math.round(sourceSize.w * totalScale));
      nextH = Math.max(1, Math.round(sourceSize.h * totalScale));
      nextText = {
        ...scaledText,
        x: Math.max(0, Math.min(nextW - 1, Math.round(layer.text.x * totalScale))),
        y: Math.max(0, Math.min(nextH - 1, Math.round(layer.text.y * totalScale))),
      };
      nextLayerOffset = offsetFromTopLeft(nextOffset, nextW, nextH);
    }
  } else {
    nextW = Math.max(1, Math.round(sourceSize.w * totalScale));
    nextH = Math.max(1, Math.round(sourceSize.h * totalScale));
    nextText = {
      ...scaledText,
      x: Math.max(0, Math.min(nextW - 1, Math.round(layer.text.x * totalScale))),
      y: Math.max(0, Math.min(nextH - 1, Math.round(layer.text.y * totalScale))),
      ...(scaledText.boxWidth !== undefined ? { boxWidth: Math.min(nextW, Math.max(1, scaledText.boxWidth)) } : {}),
      ...(scaledText.boxHeight !== undefined ? { boxHeight: Math.min(nextH, Math.max(1, scaledText.boxHeight)) } : {}),
    };
    nextLayerOffset = offsetFromTopLeft(nextOffset, nextW, nextH);
  }

  if (!Number.isSafeInteger(nextW) || !Number.isSafeInteger(nextH) || nextW < 1 || nextH < 1
    || !Number.isSafeInteger(nextW * nextH * 8)
    || !Number.isFinite(nextLayerOffset.x) || !Number.isFinite(nextLayerOffset.y)) {
    return null;
  }

  const size = { w: nextW, h: nextH };
  // The pixel box is fitted to the words again, so an area is read from where the stretched layer would lie.
  const stretched = { w: layer.size.w * scale, h: layer.size.h * scale };
  const effects = rebaseAdjustmentAreas(
    layer.effects,
    layerUnitMap({ ...layer, offset: offsetFromTopLeft(nextOffset, stretched.w, stretched.h), size: stretched }, 0, 0),
    layerUnitMap({ ...layer, offset: nextLayerOffset, size }, 0, 0),
  );
  return { quad: undefined, offset: nextLayerOffset, size, sourceSize: { ...size }, text: nextText, effects };
}

export interface RescaledGeometryTextLayer {
  readonly before: Layer;
  readonly after: Layer;
}

/**
 * Sets uniformly scaled text layers at their new type size during Image Size or a scaling Crop so the
 * Text panel's size matches the drawn letters and typing a new size draws at that exact size.
 */
export function scaleDocumentGeometryText(
  before: Document,
  after: Document,
  plan: Pick<DocumentGeometryPlan, 'operation' | 'outputSize' | 'mapPoint'>,
  maxTextureSize: number,
  rendered: boolean,
  options?: Readonly<{ allowMasked?: boolean }>,
): { readonly document: Document; readonly rescaled: readonly RescaledGeometryTextLayer[] } {
  const { operation, outputSize } = plan;
  const allowMasked = options?.allowMasked ?? !rendered;
  let scale = 1;
  if (operation.kind === 'scale-image') {
    const scaleX = outputSize.w / before.width;
    const scaleY = outputSize.h / before.height;
    const maxScale = Math.max(scaleX, scaleY);
    // Allow 1-px integer rounding on linked proportions while leaving genuinely stretched resizes alone.
    const tolerance = Math.max(1e-3, 1.5 / Math.max(1, Math.min(outputSize.w, outputSize.h)));
    if (!Number.isFinite(maxScale) || maxScale <= 0 || Math.abs(scaleX - scaleY) > tolerance * maxScale) {
      return { document: after, rescaled: [] };
    }
    scale = Math.sqrt(scaleX * scaleY);
  } else if (operation.kind === 'crop' && operation.outputSquarePixels !== undefined && operation.outputSquarePixels !== operation.width) {
    scale = operation.outputSquarePixels / operation.width;
  } else {
    return { document: after, rescaled: [] };
  }
  if (!Number.isFinite(scale) || scale <= 0 || Math.abs(scale - 1) <= 1e-6) {
    return { document: after, rescaled: [] };
  }

  const beforeById = new Map(before.layers.map((layer) => [layer.id, layer]));
  const rescaled: RescaledGeometryTextLayer[] = [];
  let changed = false;
  const layers = after.layers.map((afterLayer) => {
    const beforeLayer = beforeById.get(afterLayer.id);
    if (!beforeLayer?.text || !afterLayer.text || beforeLayer.quad || afterLayer.quad || (!allowMasked && beforeLayer.hasMask)) {
      return afterLayer;
    }
    const nextTopLeft = plan.mapPoint(layerDocumentCorners(beforeLayer)[0]!);
    const scaled = planUniformTextScale({ ...beforeLayer, locked: false, rotation: afterLayer.rotation }, scale, nextTopLeft, rendered, allowMasked);
    if (!scaled || scaled.sourceSize.w > maxTextureSize || scaled.sourceSize.h > maxTextureSize) {
      return afterLayer;
    }
    const nextLayer: Layer = { ...afterLayer, ...scaled, locked: afterLayer.locked };
    rescaled.push({ before: beforeLayer, after: nextLayer });
    changed = true;
    return nextLayer;
  });
  return changed ? { document: { ...after, layers }, rescaled } : { document: after, rescaled: [] };
}
