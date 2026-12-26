import { pointTextAtDraftOriginV1, textBoxReachV1 } from '@/lib/text/pointTextSourcePlan';
import { readableTextOf, refitReadableText, stylesWithReadableText, type ReadableText } from '@/lib/text/readableText';
import { textBoxShowingWords } from '@/lib/text/textBoxGrowth';
import { textInStyle, type PhotoForTextStyle } from '@/lib/text/textStyleOnPhoto';
import type { TextStylePreset } from '@/lib/text/textStylePresets';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { normalizeTextUpdate } from '@/state/textStateHelpers';

const drawnScale = (layer: Layer) => layer.size.w / Math.max(1, layerSourceSize(layer).w);

export function layerWithReadableText(layer: Layer, readable: ReadableText | null): Layer {
  return layer.text ? { ...layer, styles: stylesWithReadableText(layer.styles, layer.text, readable, drawnScale(layer)) } : layer;
}

/** Its letters' shadow again at the right size and color, once the letters changed. */
export function layerWithReadableRefit(before: Layer, after: Layer): Layer {
  if (!before.text || !after.text || after.styles.length === 0) return after;
  const styles = refitReadableText(after.styles, before.text, after.text, drawnScale(before));
  return styles === after.styles ? after : { ...after, styles };
}

/**
 * A text layer wearing a type style: the committed change and the picture shown before it are both made here.
 * `growsWithText` is false where a layer keeps its pixels' size, and its words must then start inside them.
 */
export function layerInTextStyle(layer: Layer, preset: TextStylePreset, photo: PhotoForTextStyle, growsWithText: boolean): Layer {
  if (!layer.text) return layer;
  const size = layerSourceSize(layer);
  const plain = layer.rotation === 0 && !layer.quad && layer.size.w === size.w && layer.size.h === size.h;
  const worn = readableTextOf(layer.styles);
  const styled = textInStyle(layer.text, preset, photo, plain ? layer.offset : null, worn);
  const admitted = normalizeTextUpdate(layer.text, styled.text, size.w, size.h);
  const text = textBoxShowingWords(layer.text, growsWithText ? pointTextAtDraftOriginV1(layer, admitted, styled.text) : admitted, textBoxReachV1(layer, growsWithText ? photo : null).bottom);
  return styled.readable ? layerWithReadableText({ ...layer, text }, styled.readable) : { ...layer, styles: worn ? stylesWithReadableText(layer.styles, text, null) : layer.styles, text };
}
