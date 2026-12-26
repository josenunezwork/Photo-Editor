import type { ReadbackPixels } from '@/engine/Compositor';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';

import { judgeTextInkInSample, type TextInkRect } from './textInk';
import type { PhotoForTextStyle } from './textStyleOnPhoto';

/** Enough for a sharp tile of a tenth of the photo, and read back in a few milliseconds. */
const SAMPLE_EDGE = 1280;

export interface PhotoUnderText extends PhotoForTextStyle {
  /** The photo without the text, reduced; null when it cannot be read just now. */
  readonly picture: ReadbackPixels | null;
  /** Where a rect of the text layer's own pixels lies on the photo; a turned one gives the box round it. */
  readonly place: (rect: TextInkRect) => TextInkRect;
}

function placeOf(layer: Layer | undefined): PhotoUnderText['place'] {
  if (!layer) return (rect) => rect;
  return (rect) => {
    const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([h, v]) => trySourceToDocumentPoint(layer, { x: rect.x + rect.w * h!, y: rect.y + rect.h * v! }));
    const xs = corners.map((corner) => corner?.x ?? rect.x + layer.offset.x);
    const ys = corners.map((corner) => corner?.y ?? rect.y + layer.offset.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };
}

/** The photo as it is under a text layer, for choosing its ink and for drawing styles on it. Nothing leaves the device. */
export function photoUnderText(document: Document, layerId: string | null, source: SmallPhotoSource | null | undefined): PhotoUnderText {
  const { height, width } = document;
  let picture: ReadbackPixels | null = null;
  try {
    const layers = document.layers.filter((layer) => layer.id !== layerId);
    picture = source?.renderer.captureCompositeSample?.({ ...document, layers, revision: nextTransientRenderRevision(0) }, SAMPLE_EDGE, true) ?? null;
  } catch { /* The styles are then drawn on a plain ground, in the ink for a dark photo. */ }
  const place = placeOf(findLayerById(document.layers, layerId ?? undefined));
  if (!picture) return { height, picture, place, width };
  const sample = picture;
  return {
    height, picture, place, width,
    // Judged on the small picture as a whole, so a caption is not decided by one speck of grain.
    judge: (box, light, dark, gap) => judgeTextInkInSample(sample, width, height, box, light, dark, gap),
  };
}
