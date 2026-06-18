import { createId, type LayerStyle, type LayerStyleType } from '@/model/Layer';

export interface LayerStylePreset {
  id: string;
  label: string;
  styles: Array<{ type: LayerStyleType; params: Record<string, number | string | boolean> }>;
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
];

const presetMap = new Map<string, LayerStylePreset>(LAYER_STYLE_PRESETS.map((preset) => [preset.id, preset]));

export function getLayerStylePreset(id: string): LayerStylePreset | undefined {
  return presetMap.get(id);
}

export function instantiateStylePreset(preset: LayerStylePreset): LayerStyle[] {
  return preset.styles.map((style) => ({ id: createId('style'), type: style.type, enabled: true, params: { ...style.params } }));
}
