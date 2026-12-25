import type { ReadbackPixels } from '@/engine/Compositor';
import { openWordSeat } from '@/state/textInShape';
import { shapeWithWords } from '@/model/shapeWithWords';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import type { Document } from '@/model/Document';

import { judgeTextInk, type TextInkRect } from './textInk';
import type { PhotoForTextStyle } from './textStyleOnPhoto';

/** Enough for a sharp tile of a tenth of the photo, and read back in a few milliseconds. */
const SAMPLE_EDGE = 1280;

export interface PhotoUnderText extends PhotoForTextStyle {
  /** The photo without the text, reduced; null when it cannot be read just now. */
  readonly picture: ReadbackPixels | null;
}

function cropOf(picture: ReadbackPixels, scale: number, rect: TextInkRect): { readonly data: Uint8Array } | null {
  const x = Math.max(0, Math.min(picture.width - 1, Math.round(rect.x * scale)));
  const y = Math.max(0, Math.min(picture.height - 1, Math.round(rect.y * scale)));
  const w = Math.min(picture.width - x, Math.max(1, Math.round(rect.w * scale)));
  const h = Math.min(picture.height - y, Math.max(1, Math.round(rect.h * scale)));
  const data = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) {
    const from = ((y + row) * picture.width + x) * 4;
    data.set(picture.data.subarray(from, from + w * 4), row * w * 4);
  }
  return { data };
}

/** The photo as it is under a text layer, for choosing its ink and for drawing styles on it. Nothing leaves the device. */
export function photoUnderText(document: Document, layerId: string | null, source: SmallPhotoSource | null | undefined): PhotoUnderText {
  const { height, width } = document;
  const layer = document.layers.find((candidate) => candidate.id === layerId);
  const pair = layer?.text && shapeWithWords(document, layer);
  const seat = pair ? openWordSeat(pair)?.settle : undefined;
  let picture: ReadbackPixels | null = null;
  try {
    const layers = document.layers.filter((layer) => layer.id !== layerId);
    picture = source?.renderer.captureCompositeSample?.({ ...document, layers, revision: nextTransientRenderRevision(0) }, SAMPLE_EDGE, true) ?? null;
  } catch { /* The styles are then drawn on a plain ground, in the ink for a dark photo. */ }
  if (!picture) return { height, picture, seat, width };
  const sample = picture;
  const scale = sample.width / width;
  return {
    height, picture, seat, width,
    // Judged on the small picture as a whole, so a caption is not decided by one speck of grain.
    judge: (box, light, dark) => judgeTextInk({ x: Math.max(0, box.x) * scale, y: Math.max(0, box.y) * scale, w: box.w * scale, h: box.h * scale },
      (rect) => cropOf(sample, 1, rect), light, dark),
  };
}
