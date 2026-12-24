import type { LayerStyleType } from '@/model/Layer';

export interface LayerStyleAddOption {
  category: string;
  description: string;
  keywords: readonly string[];
  label: string;
  type: LayerStyleType;
}

export interface LayerStyleQuickStartOption {
  label: string;
  type: LayerStyleType;
}

export interface LayerStyleSearchEmptyState {
  actionLabel: string;
  body: string;
  title: string;
}

export interface LayerStylePresetSaveMeta {
  ariaLabel: string;
  disabled: boolean;
  tooltip: string;
}

export interface LayerStylePresetSearchEmptyState {
  actionLabel: string;
  body: string;
  title: string;
}

export interface LayerStylePresetSearchPreset {
  label: string;
  styles: readonly { type: LayerStyleType }[];
}

export interface LayerStyleStackToggleMeta {
  active: boolean;
  ariaLabel: string;
  nextEnabled: boolean;
  tooltip: string;
}

export const LAYER_STYLE_LABELS: Record<LayerStyleType, string> = {
  'drop-shadow': 'Drop Shadow',
  'inner-shadow': 'Inner Shadow',
  'outer-glow': 'Outer Glow',
  'inner-glow': 'Inner Glow',
  'bevel-emboss': 'Bevel & Emboss',
  stroke: 'Stroke',
  'color-overlay': 'Color Overlay',
  'gradient-overlay': 'Gradient Overlay',
};

