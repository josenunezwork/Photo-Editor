import { isRecord } from '@/lib/guards';
import { listJsonKeepingUnreadable } from '@/lib/library/unreadableStoredRows';
import { createId, type LayerStyle, type LayerStyleType } from '@/model/Layer';

export interface LayerStylePreset {
  id: string;
  label: string;
  styles: Array<{ type: LayerStyleType; params: Record<string, number | string | boolean>; enabled?: boolean }>;
}

export interface LayerStylePresetButtonMeta {
  ariaLabel: string;
  tooltip: string;
}

function styleCountLabel(count: number): string {
  return count.toString() + ' layer ' + (count === 1 ? 'style' : 'styles');
}

export function layerStylePresetButtonMeta(
  preset: Pick<LayerStylePreset, 'label' | 'styles'>,
): LayerStylePresetButtonMeta {
  const count = styleCountLabel(preset.styles.length);

  return {
    ariaLabel: 'Apply ' + preset.label + ' style preset, ' + count,
    tooltip: 'Add ' + count + ' to this layer',
  };
}

export const LAYER_STYLE_PRESETS: LayerStylePreset[] = [
  { id: 'soft-shadow', label: 'Soft Shadow', styles: [{ type: 'drop-shadow', params: { color: '#000000', opacity: 0.45, distance: 6, angle: 135, size: 18 } }] },
  { id: 'hard-shadow', label: 'Hard Shadow', styles: [{ type: 'drop-shadow', params: { color: '#000000', opacity: 0.7, distance: 10, angle: 135, size: 3 } }] },
  { id: 'outline', label: 'Outline', styles: [{ type: 'stroke', params: { color: '#101014', opacity: 1, width: 4, placement: 'center' } }] },
  {
    id: 'neon',
    label: 'Neon Glow',
    styles: [
      { type: 'outer-glow', params: { color: '#22e0ff', opacity: 0.9, size: 22 } },
      { type: 'stroke', params: { color: '#ffffff', opacity: 1, width: 2, placement: 'center' } },
    ],
  },
  {
    id: 'sticker',
    label: 'Sticker',
    styles: [
      { type: 'stroke', params: { color: '#ffffff', opacity: 1, width: 10, placement: 'outside' } },
      { type: 'drop-shadow', params: { color: '#000000', opacity: 0.4, distance: 8, angle: 135, size: 12 } },
    ],
  },
  {
    id: 'glow-pop',
    label: 'Glow Pop',
    styles: [
      { type: 'color-overlay', params: { color: '#ff3b6b', opacity: 0.35 } },
      { type: 'outer-glow', params: { color: '#ff3b6b', opacity: 0.7, size: 18 } },
    ],
  },
  {
    id: 'embossed',
    label: 'Embossed',
    styles: [
      { type: 'inner-glow', params: { color: '#ffffff', opacity: 0.55, size: 6 } },
      { type: 'inner-shadow', params: { color: '#000000', opacity: 0.5, distance: 5, angle: 135, size: 5 } },
    ],
  },
  {
    id: 'chrome',
    label: 'Chrome',
    styles: [
      { type: 'gradient-overlay', params: { color1: '#f4f7fb', color2: '#5b6473', angle: 90, opacity: 1 } },
      { type: 'inner-shadow', params: { color: '#000000', opacity: 0.35, distance: 4, angle: 90, size: 4 } },
      { type: 'stroke', params: { color: '#2a2f38', opacity: 1, width: 2, placement: 'outside' } },
    ],
  },
  {
    id: 'gold-foil',
    label: 'Gold Foil',
    styles: [
      { type: 'gradient-overlay', params: { color1: '#fff1a8', color2: '#9f6b16', angle: 90, opacity: 1 } },
      { type: 'bevel-emboss', params: { highlightColor: '#fff7c2', shadowColor: '#5a3509', angle: 135, size: 8, depth: 1.25, opacity: 0.85 } },
      { type: 'inner-shadow', params: { color: '#6b440d', opacity: 0.35, distance: 3, angle: 225, size: 5 } },
      { type: 'drop-shadow', params: { color: '#000000', opacity: 0.32, distance: 5, angle: 135, size: 10 } },
    ],
  },
  {
    id: 'beveled-button',
    label: 'Beveled Button',
    styles: [
      { type: 'bevel-emboss', params: { highlightColor: '#ffffff', shadowColor: '#000000', angle: 135, size: 10, depth: 1.4, opacity: 0.85 } },
      { type: 'drop-shadow', params: { color: '#000000', opacity: 0.4, distance: 5, angle: 135, size: 10 } },
    ],
  },
  {
    id: 'frosted-glass',
    label: 'Frosted Glass',
    styles: [
      { type: 'inner-glow', params: { color: '#ffffff', opacity: 0.5, size: 24 } },
      { type: 'stroke', params: { color: '#ffffff', opacity: 0.6, width: 2, placement: 'inside' } },
      { type: 'drop-shadow', params: { color: '#0a1020', opacity: 0.4, distance: 6, angle: 135, size: 16 } },
    ],
  },
];

const presetMap = new Map<string, LayerStylePreset>(LAYER_STYLE_PRESETS.map((preset) => [preset.id, preset]));

export function getLayerStylePreset(id: string): LayerStylePreset | undefined {
  return presetMap.get(id);
}

export function instantiateStylePreset(preset: LayerStylePreset): LayerStyle[] {
  return preset.styles.map((style) => ({ id: createId('style'), type: style.type, enabled: style.enabled ?? true, params: { ...style.params } }));
}

const PIXEL_PARAMS = ['width', 'distance', 'size'];

/** The preset with its pixel sizes multiplied, in whole pixels and never thinner than one. */
export function scaleLayerStylePreset(preset: LayerStylePreset, scale: number): LayerStylePreset {
  if (scale === 1) return preset;
  return { ...preset, styles: preset.styles.map((style) => ({ ...style, params: Object.fromEntries(Object.entries(style.params)
    .map(([key, value]) => [key, typeof value === 'number' && value > 0 && PIXEL_PARAMS.includes(key) ? Math.max(1, Math.round(value * scale)) : value])) })) };
}

const CUSTOM_LAYER_STYLE_PRESETS_KEY = 'gimpshop:customLayerStylePresets';

/** Every style is checked too: applying or drawing a preset reads each one's `type` and spreads its `params`. */
function isStoredLayerStylePreset(value: unknown): value is LayerStylePreset {
  return isRecord(value) && typeof value.id === 'string' && typeof value.label === 'string' && Array.isArray(value.styles)
    && value.styles.every(style => isRecord(style) && typeof style.type === 'string' && isRecord(style.params)
      && Object.values(style.params).every(param => typeof param === 'number' ? Number.isFinite(param) : typeof param === 'string' || typeof param === 'boolean')
      && (style.enabled === undefined || typeof style.enabled === 'boolean'));
}

export function loadCustomLayerStylePresets(): LayerStylePreset[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CUSTOM_LAYER_STYLE_PRESETS_KEY) : null;

    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(isStoredLayerStylePreset);
  } catch {
    return [];
  }
}

export type LayerStylePresetStorageResult = Readonly<{ code: 'stored' }>
  | Readonly<{ code: 'refused'; reason: 'storage-unavailable' | 'storage-write-failed' }>;

export function persistCustomLayerStylePresets(presets: LayerStylePreset[]): LayerStylePresetStorageResult {
  try {
    if (typeof localStorage === 'undefined') return { code: 'refused', reason: 'storage-unavailable' };
    localStorage.setItem(CUSTOM_LAYER_STYLE_PRESETS_KEY, listJsonKeepingUnreadable(
      presets, localStorage.getItem(CUSTOM_LAYER_STYLE_PRESETS_KEY), row => (isStoredLayerStylePreset(row) ? row : null)));
    return { code: 'stored' };
  } catch {
    return { code: 'refused', reason: 'storage-write-failed' };
  }
}
