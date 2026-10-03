import type { LayerStylePreset } from '@/engine/layerStylePresets';
import { isRecord } from '@/lib/guards';
import type { LayerStyle } from '@/model/Layer';
import { LAYER_STYLE_LABELS } from './layerStyleMeta';

/** Copy only the scalar parameter vocabulary used by native layer styles. */
export function detachLayerStylePreset(preset: LayerStylePreset): LayerStylePreset | null {
  if (typeof preset.id !== 'string' || typeof preset.label !== 'string' || !Array.isArray(preset.styles)) return null;
  const styles: LayerStylePreset['styles'] = [];
  for (const style of preset.styles) {
    if (!style || !Object.hasOwn(LAYER_STYLE_LABELS, style.type) || !isRecord(style.params)
      || (style.enabled !== undefined && typeof style.enabled !== 'boolean')) return null;
    const params: LayerStylePreset['styles'][number]['params'] = {};
    for (const [key, value] of Object.entries(style.params)) {
      if (typeof value !== 'string' && typeof value !== 'boolean' && (typeof value !== 'number' || !Number.isFinite(value))) return null;
      Object.defineProperty(params, key, { value, enumerable: true, writable: true, configurable: true });
    }
    styles.push({ type: style.type, enabled: style.enabled, params });
  }
  return { id: preset.id, label: preset.label, styles };
}

export function captureLayerStylePreset(styles: readonly LayerStyle[]): LayerStylePreset['styles'] | null {
  return detachLayerStylePreset({ id: '', label: '', styles: styles.map(style => ({ type: style.type, enabled: style.enabled, params: style.params })) })?.styles ?? null;
}
