import { instantiateStylePreset, type LayerStylePreset } from '@/engine/layerStylePresets';
import { stylesWithPresetAdded } from '@/lib/layer/presetAddedStyles';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import { planPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { renderTextToPixels } from '@/lib/text/text';
import { formatTextRuns, wholeTextStyle, type TextFormatRange } from '@/lib/text/textRunFormatting';
import type { PhotoForTextStyle } from '@/lib/text/textStyleOnPhoto';
import type { TextStylePreset } from '@/lib/text/textStylePresets';
import type { Document } from '@/model/Document';
import { activeLayerOf, createId, layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { layerStyleTargetRefusal } from '@/state/slices/layerStyleSlice';
import { layerInTextStyle, layerWithReadableRefit } from '@/state/textStyleLayer';

/** The photo as it would look with a preset applied. Compositor input only: nothing here reaches the store. */
export interface StylePresetPreviewFrame {
  readonly source: Document;
  readonly preview: Document;
  readonly affectedEffectNodeIds: readonly string[];
  /** Frees what the frame drew for itself. */
  readonly dispose: () => void;
}

function shownActiveLayer(): { source: Document; layer: Layer } | null {
  const source = useEditorStore.getState().document;
  const layer = activeLayerOf(source);
  return source && layer && effectivelyVisibleLayers(source).some((shown) => shown.id === layer.id) ? { layer, source } : null;
}

function withLayer(source: Document, layerId: string, next: Layer): Document {
  return { ...source, activeLayerId: next.id, layers: source.layers.map((layer) => (layer.id === layerId ? next : layer)) };
}

export function layerStylePresetPreviewFrame(preset: LayerStylePreset): StylePresetPreviewFrame | null {
  const target = shownActiveLayer();
  if (!target || !preset.styles.length || layerStyleTargetRefusal(target.layer)) return null;
  const { layer, source } = target;
  const styles = stylesWithPresetAdded(layer.styles, instantiateStylePreset(preset), true);
  return { affectedEffectNodeIds: [], dispose: () => undefined, preview: withLayer(source, layer.id, { ...layer, styles }), source };
}

/**
 * Text is drawn from stored pixels, so the restyled words need pixels of their own. They go to a stand-in layer with a
 * fresh id: writing them to the real layer would change the photo itself.
 */
export function textLayerPreviewFrame(change: (layer: Layer, layers: readonly Layer[], growsWithText: boolean) => Layer): StylePresetPreviewFrame | null {
  const target = shownActiveLayer();
  const bridge = useEditorStore.getState().resourceBridge;
  if (!target?.layer.text || target.layer.locked || !bridge) return null;
  const { layer, source } = target;
  const changed = layerWithReadableRefit(layer, change(layer, source.layers, true));
  if (!changed.text) return null;
  const plan = planPointTextLayerV1(changed, changed.text, source.layers);
  if (plan.kind === 'refused') return null;
  const standIn: Layer = { ...plan.layer, id: createId('text-style-preview') };
  const { w, h } = layerSourceSize(standIn);
  if (w > (bridge.maxTextureSize ?? Infinity) || h > (bridge.maxTextureSize ?? Infinity)) return null;
  const dispose = () => { if (useEditorStore.getState().resourceBridge === bridge) bridge.disposeLayer(standIn.id); };
  try {
    const pixels = renderTextToPixels(standIn.text!, w, h);
    // A masked layer never changes size here, and its copy brings the mask along.
    if (layer.hasMask) bridge.duplicateLayer(layer.id, standIn);
    const drawn = layer.hasMask ? bridge.replaceLayerPixelsChecked?.(standIn, w, h, pixels) : bridge.installLayerPixelsChecked?.(standIn, w, h, pixels);
    if (drawn === true) {
      return { affectedEffectNodeIds: layer.effects.map((effect) => effect.id), dispose, preview: withLayer(source, layer.id, standIn), source };
    }
  } catch { /* No room for the picture: the photo stays as it is. */ }
  dispose();
  return null;
}

export function textStylePresetPreviewFrame(preset: TextStylePreset, photo: PhotoForTextStyle): StylePresetPreviewFrame | null {
  return textLayerPreviewFrame((layer, layers, growsWithText) => layerInTextStyle(layer, layers, preset, photo, growsWithText));
}

/** A font for all of the words, or for the letters in `range`. */
export function textFontPreviewFrame(fontFamily: string, range: TextFormatRange | null): StylePresetPreviewFrame | null {
  return textLayerPreviewFrame((layer) => {
    if (!layer.text) return layer;
    const styled = range ? formatTextRuns(layer.text, range, { kind: 'patch', style: { fontFamily } }) : null;
    return { ...layer, text: styled ? styled.ok ? styled.text : layer.text : { ...layer.text, ...wholeTextStyle(layer.text, { fontFamily }) } };
  });
}
