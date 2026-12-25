import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import { photoUnderText, type PhotoUnderText } from '@/lib/text/photoUnderText';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { shapeWithWords } from '@/model/shapeWithWords';

import { openWordSeat } from './textInShape';

/** The photo under a text layer, for putting a style on it; words in the middle of a badge then keep to its room. */
export function photoUnderWords(document: Document, layerId: string | null, source: SmallPhotoSource | null | undefined): PhotoUnderText {
  const layer = findLayerById(document.layers, layerId ?? undefined);
  const pair = layer?.text ? shapeWithWords(document, layer) : null;
  return { ...photoUnderText(document, layerId, source), seat: pair ? openWordSeat(pair)?.settle : undefined };
}
