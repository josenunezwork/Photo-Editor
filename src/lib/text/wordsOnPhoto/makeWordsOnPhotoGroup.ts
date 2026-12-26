import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { stylesWithReadableText } from '@/lib/text/readableText';
import { textLayerNameFromContent } from '@/lib/text/textLayerName';
import type { Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { layerName } from '@/state/editorStateHelpers';

import type { SetWords } from './setWords';

/** Ordinary text layers in one ordinary group. The lowest words come first, so that the Layers panel lists them as they are read. */
export function makeWordsOnPhotoGroup(document: Document, { parts }: SetWords): { readonly group: Layer; readonly textLayers: readonly Layer[] } {
  const size = { width: document.width, height: document.height };
  const nameOf = (content: string) => textLayerNameFromContent(content) || 'Words';
  const name = nameOf((parts.find(({ part }) => part === 'title') ?? parts[0]!).text.content);
  const group = createGroupLayer({ ...size, name: document.layers.some((layer) => layer.name === name) ? layerName(document, name) : name });
  const textLayers = [...parts].reverse().map(({ readable, text }) => planNewPointTextLayerV1({
    ...createRasterLayer({ ...size, name: nameOf(text.content), parentId: group.id }), text, styles: stylesWithReadableText([], text, readable),
  }));
  return { group, textLayers };
}
