import { instantiateStylePreset, type LayerStylePreset } from '@/engine/layerStylePresets';
import { stylesWithPresetAdded } from '@/lib/layer/presetAddedStyles';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { layerStyleTargetRefusal } from '@/state/slices/layerStyleSlice';

/** The photo as it would look with a preset applied. Compositor input only: nothing here reaches the store. */
export interface StylePresetPreviewFrame {
  readonly source: Document;
  readonly preview: Document;
  readonly affectedEffectNodeIds: readonly string[];
  /** Frees what the frame drew for itself. */
  readonly dispose: () => void;
}

export function shownActiveLayer(): { source: Document; layer: Layer } | null {
  const source = useEditorStore.getState().document;
  const layer = activeLayerOf(source);
  return source && layer && effectivelyVisibleLayers(source).some((shown) => shown.id === layer.id) ? { layer, source } : null;
}

export function withLayer(source: Document, layerId: string, next: Layer): Document {
  return { ...source, activeLayerId: next.id, layers: source.layers.map((layer) => (layer.id === layerId ? next : layer)) };
}

export function layerStylePresetPreviewFrame(preset: LayerStylePreset): StylePresetPreviewFrame | null {
  const target = shownActiveLayer();
  if (!target || !preset.styles.length || layerStyleTargetRefusal(target.layer)) return null;
  const { layer, source } = target;
  const styles = stylesWithPresetAdded(layer.styles, instantiateStylePreset(preset), true);
  return { affectedEffectNodeIds: [], dispose: () => undefined, preview: withLayer(source, layer.id, { ...layer, styles }), source };
}
