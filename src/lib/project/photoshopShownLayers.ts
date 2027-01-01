import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';

import { exportPhotoshopPointText } from './photoshopTextExport';

/** Draws a document made of one layer. */
export type DrawPhotoshopLayer = (document: Document) => ReadbackPixels | null;

interface Frame { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** The layer as it stands in the picture: at its size there, turned, adjusted and with its mask as it is applied. */
export interface ShownPhotoshopLayer {
  readonly layer: Layer;
  readonly pixels: ReadbackPixels;
  readonly mask: ReadbackPixels | null;
}

const isAdjusted = (layer: Layer) => layer.effects.some(({ enabled }) => enabled);

/** Photoshop has no plain pixel layer that is scaled, turned or adjusted afterwards, so these are drawn first. */
function mustBeDrawn(layer: Layer): boolean {
  if (layer.type !== 'raster') return false;
  const source = layerSourceSize(layer);
  const changed = Boolean(layer.quad) || Math.abs(layer.rotation) > 1e-6 || Math.abs(layer.size.w - source.w) > 1e-6 || Math.abs(layer.size.h - source.h) > 1e-6
    || isAdjusted(layer) || (layer.hasMask && hasNonDefaultMaskProperties(layer.maskProperties));
  // Words that stay words in Photoshop are worth more than their exact look.
  return changed && !(layer.text && 'text' in exportPhotoshopPointText(layer));
}

/** The part of the plane a layer is drawn in, or null when its stored pixels already are what is shown. */
export function photoshopLayerFrame(document: Document, layer: Layer): Frame | null {
  if (!mustBeDrawn(layer)) return null;
  const canvas = { x: 0, y: 0, w: document.width, h: document.height };
  // Some adjustments follow the place in the picture, so an adjusted layer is drawn in the picture itself.
  if (isAdjusted(layer)) return canvas;
  const bounds = layerDocumentBounds(layer);
  const x = Math.floor(bounds.x + 1e-6), y = Math.floor(bounds.y + 1e-6);
  const frame = { x, y, w: Math.ceil(bounds.x + bounds.w - 1e-6) - x, h: Math.ceil(bounds.y + bounds.h - 1e-6) - y };
  const fits = [frame.x, frame.y, frame.w, frame.h].every(Number.isFinite) && frame.w > 0 && frame.h > 0
    && frame.w <= document.width * 2 && frame.h <= document.height * 2;
  return fits ? frame : canvas;
}

export function drawShownPhotoshopLayer(document: Document, layer: Layer, draw: DrawPhotoshopLayer): ShownPhotoshopLayer | null {
  const frame = photoshopLayerFrame(document, layer);
  if (!frame) return null;
  const move = ({ x, y }: { readonly x: number; readonly y: number }) => ({ x: x - frame.x, y: y - frame.y });
  // Opacity, blending, clipping and styles are written to the file on their own.
  const alone: Layer = { ...layer, visible: true, opacity: 1, blendMode: 'normal', clipToBelow: false, parentId: null, styles: [], blendIf: undefined,
    offset: move(layer.offset), ...(layer.quad ? { quad: { ...layer.quad, corners: layer.quad.corners.map(move) as unknown as typeof layer.quad.corners } } : {}) };
  const drawn = (part: Layer) => draw({ ...document, width: frame.w, height: frame.h, layers: [part], selection: null });
  const whole = drawn({ ...alone, hasMask: false });
  const box = whole && paintedBox(whole);
  if (!whole || !box) return null;
  const masked = layer.hasMask ? drawn({ ...alone, maskEnabled: true }) : null;
  if (layer.hasMask && !masked) return null;
  const size = { w: box.w, h: box.h };
  return {
    layer: { ...layer, offset: { x: frame.x + box.x, y: frame.y + box.y }, size, sourceSize: size, rotation: 0, quad: undefined, effects: [], maskProperties: undefined, text: undefined },
    pixels: cut(whole, box),
    mask: masked && coverage(cut(masked, box), cut(whole, box)),
  };
}

export function hasNonDefaultMaskProperties(maskProperties: Layer['maskProperties']): boolean {
  if (!maskProperties) {
    return false;
  }

  if (maskProperties.inverted === true) {
    return true;
  }

  if (typeof maskProperties.feather === 'number' && Number.isFinite(maskProperties.feather) && maskProperties.feather > 1e-6) {
    return true;
  }

  if (typeof maskProperties.density === 'number' && Number.isFinite(maskProperties.density) && maskProperties.density < 1 - 1e-6) {
    return true;
  }

  const offset = maskProperties.offset;
  return Boolean(
    offset
    && (
      (Number.isFinite(offset.x) && Math.abs(offset.x) > 1e-6)
      || (Number.isFinite(offset.y) && Math.abs(offset.y) > 1e-6)
    ),
  );
}

function paintedBox({ width, height, data }: ReadbackPixels): Frame | null {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0, at = y * width * 4 + 3; x < width; x += 1, at += 4) {
      if (data[at] === 0) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

function cut({ width, data }: ReadbackPixels, box: Frame): ReadbackPixels {
  const out = new Uint8Array(box.w * box.h * 4);
  for (let row = 0; row < box.h; row += 1) {
    const from = ((box.y + row) * width + box.x) * 4;
    out.set(data.subarray(from, from + box.w * 4), row * box.w * 4);
  }
  return { width: box.w, height: box.h, data: out };
}

/** How much of each pixel the mask lets through. */
function coverage(masked: ReadbackPixels, whole: ReadbackPixels): ReadbackPixels {
  const data = masked.data;
  for (let at = 0; at < data.length; at += 4) {
    const full = whole.data[at + 3]!;
    data[at] = data[at + 1] = data[at + 2] = full === 0 ? 255 : Math.min(255, Math.round(data[at + 3]! * 255 / full));
    data[at + 3] = 255;
  }
  return masked;
}
