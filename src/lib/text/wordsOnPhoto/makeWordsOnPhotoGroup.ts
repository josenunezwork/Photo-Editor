import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { stylesWithReadableText } from '@/lib/text/readableText';
import { textLayerNameFromContent } from '@/lib/text/textLayerName';
import type { Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { layerName } from '@/state/editorStateHelpers';

import type { WordsLayoutItem, WordsOnPhotoLayout } from './arrangements';

export interface WordsOnPhotoGroup {
  readonly group: Layer;
  /** Ordinary editable text layers in Document.layers stack order (bottom-to-top, so the panel lists them top-to-bottom). */
  readonly textLayers: readonly Layer[];
}

function layerTitleForItem(item: WordsLayoutItem): string {
  const fromWords = textLayerNameFromContent(item.text.content);
  if (fromWords) return fromWords;
  return item.role === 'title' ? 'Title' : item.role === 'second' ? 'Second line' : 'Small line';
}

/**
 * Turns a chosen Words on Photo arrangement into one ordinary layer group containing ordinary
 * editable text layers (with the app's own Readable soft shade style attached only where needed).
 */
export function makeWordsOnPhotoGroup(document: Document, layout: WordsOnPhotoLayout): WordsOnPhotoGroup | null {
  if (layout.items.length === 0) return null;
  const size = { width: document.width, height: document.height };
  const titleItem = layout.items.find((item) => item.role === 'title') ?? layout.items[0]!;
  const groupBase = textLayerNameFromContent(titleItem.text.content) || 'Words on Photo';
  const groupName = document.layers.some((layer) => layer.name === groupBase) ? layerName(document, groupBase) : groupBase;
  const group = createGroupLayer({ ...size, name: groupName });

  // Reverse visual order so the Layers panel (which lists topmost layer first) shows the lines
  // top-to-bottom as they appear on the photograph.
  const textLayers: Layer[] = [...layout.items].reverse().map((item) => {
    const base = createRasterLayer({ ...size, name: layerTitleForItem(item), parentId: group.id });
    const styles = item.readable ? stylesWithReadableText([], item.text, item.readable) : [];
    const planned = planNewPointTextLayerV1({ ...base, text: item.text, styles });
    return planned;
  });

  return { group, textLayers };
}
