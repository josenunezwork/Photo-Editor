import type { LayerStyle, LayerStyleType } from '@/model/Layer';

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

export const EMPTY_LAYER_STYLE_QUICK_START_TYPES = ['drop-shadow', 'stroke', 'outer-glow'] as const satisfies LayerStyleType[];

export const LAYER_STYLE_ADD_OPTIONS: readonly LayerStyleAddOption[] = [
  {
    category: 'Shadow',
    description: 'Cast depth behind the layer with distance, angle, blur, and opacity controls.',
    keywords: ['depth', 'cast', 'offset'],
    label: LAYER_STYLE_LABELS['drop-shadow'],
    type: 'drop-shadow',
  },
  {
    category: 'Shadow',
    description: 'Shade the inside edge for inset depth and pressed-surface treatments.',
    keywords: ['inset', 'pressed', 'inside'],
    label: LAYER_STYLE_LABELS['inner-shadow'],
    type: 'inner-shadow',
  },
  {
    category: 'Glow',
    description: 'Add a soft halo around transparent edges for light, neon, or bloom finishes.',
    keywords: ['halo', 'neon', 'bloom'],
    label: LAYER_STYLE_LABELS['outer-glow'],
    type: 'outer-glow',
  },
  {
    category: 'Glow',
    description: 'Glow inward from the layer edge for glass, light leak, and rim treatments.',
    keywords: ['rim', 'inside', 'light'],
    label: LAYER_STYLE_LABELS['inner-glow'],
    type: 'inner-glow',
  },
  {
    category: 'Surface',
    description: 'Model raised or engraved edges with highlight, shadow, depth, and size.',
    keywords: ['emboss', 'bevel', 'raised', 'engraved'],
    label: LAYER_STYLE_LABELS['bevel-emboss'],
    type: 'bevel-emboss',
  },
  {
    category: 'Edge',
    description: 'Draw a configurable outline inside, centered on, or outside the layer edge.',
    keywords: ['outline', 'border', 'keyline'],
    label: LAYER_STYLE_LABELS.stroke,
    type: 'stroke',
  },
  {
    category: 'Overlay',
    description: 'Tint the layer with a solid color while preserving the original alpha.',
    keywords: ['tint', 'recolor', 'fill'],
    label: LAYER_STYLE_LABELS['color-overlay'],
    type: 'color-overlay',
  },
  {
    category: 'Overlay',
    description: 'Blend a two-color gradient across the layer with angle and opacity controls.',
    keywords: ['ramp', 'duotone', 'color grade'],
    label: LAYER_STYLE_LABELS['gradient-overlay'],
    type: 'gradient-overlay',
  },
];

function numberParam(style: LayerStyle, name: string, fallback: number): number {
  const value = style.params[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringParam(style: LayerStyle, name: string, fallback: string): string {
  const value = style.params[name];
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function px(value: number): string {
  return Math.round(value).toString() + ' px';
}

function degrees(value: number): string {
  return Math.round(value).toString() + ' deg';
}

function compactNumber(value: number): string {
  return Number.isInteger(value) ? value.toString() : value.toFixed(1);
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function matchesStyleOption(option: LayerStyleAddOption, normalizedQuery: string): boolean {
  if (option.label.toLowerCase().includes(normalizedQuery)) {
    return true;
  }

  if (option.category.toLowerCase().includes(normalizedQuery)) {
    return true;
  }

  if (option.description.toLowerCase().includes(normalizedQuery)) {
    return true;
  }

  return option.keywords.some((keyword) => keyword.toLowerCase().includes(normalizedQuery));
}

function matchesLayerStylePreset(preset: LayerStylePresetSearchPreset, normalizedQuery: string): boolean {
  if (preset.label.toLowerCase().includes(normalizedQuery)) {
    return true;
  }

  const styleCount = Math.max(0, Math.floor(preset.styles.length));
  const countTerms = [
    styleCount.toString(),
    styleCount.toString() + ' effect',
    styleCount.toString() + ' effects',
    'fx',
    'preset',
  ];

  if (countTerms.some((term) => term.includes(normalizedQuery))) {
    return true;
  }

  return preset.styles.some((style) => {
    const label = LAYER_STYLE_LABELS[style.type];
    const terms = [style.type, label];

    return terms.some((term) => term.toLowerCase().includes(normalizedQuery));
  });
}

export function layerStyleOpacityPercent(style: LayerStyle): number {
  return Math.round(numberParam(style, 'opacity', 1) * 100);
}

export function layerStyleMetaText(style: LayerStyle): string {
  const parts = [layerStyleOpacityPercent(style).toString() + '%'];

  if (style.type === 'drop-shadow' || style.type === 'inner-shadow') {
    parts.push(px(numberParam(style, 'distance', 0)) + ' distance', px(numberParam(style, 'size', 0)) + ' blur');
  } else if (style.type === 'outer-glow' || style.type === 'inner-glow') {
    parts.push(px(numberParam(style, 'size', 0)) + ' size');
  } else if (style.type === 'bevel-emboss') {
    parts.push(compactNumber(numberParam(style, 'depth', 1)) + ' depth', px(numberParam(style, 'size', 0)) + ' size');
  } else if (style.type === 'stroke') {
    parts.push(px(numberParam(style, 'width', 0)), titleCase(stringParam(style, 'placement', 'outside')));
  } else if (style.type === 'color-overlay') {
    parts.push(stringParam(style, 'color', '#000000').toUpperCase());
  } else if (style.type === 'gradient-overlay') {
    parts.push(degrees(numberParam(style, 'angle', 0)));
  }

  if (!style.enabled) {
    parts.push('Disabled');
  }

  return parts.join(' · ');
}

export function emptyLayerStyleQuickStartOptions(): LayerStyleQuickStartOption[] {
  return EMPTY_LAYER_STYLE_QUICK_START_TYPES.map((type) => ({
    label: LAYER_STYLE_LABELS[type],
    type,
  }));
}

export function layerStyleAddOptions(): LayerStyleAddOption[] {
  return LAYER_STYLE_ADD_OPTIONS.map((option) => ({
    ...option,
    keywords: [...option.keywords],
  }));
}

export function filterLayerStyleOptions(
  options: readonly LayerStyleAddOption[],
  query: string,
): LayerStyleAddOption[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return options.map((option) => ({
      ...option,
      keywords: [...option.keywords],
    }));
  }

  return options
    .filter((option) => matchesStyleOption(option, normalizedQuery))
    .map((option) => ({
      ...option,
      keywords: [...option.keywords],
    }));
}

export function layerStyleSearchEmptyState(query: string): LayerStyleSearchEmptyState | null {
  const trimmed = query.trim();

  if (!trimmed) {
    return null;
  }

  return {
    actionLabel: 'Clear search',
    body: 'No layer effects match “' + trimmed + '”. Clear search to show every style effect.',
    title: 'No matching effects',
  };
}

function layerStyleCountLabel(count: number): string {
  return count.toString() + ' layer ' + (count === 1 ? 'effect' : 'effects');
}

export function layerStylePresetSaveMeta(styleCount: number): LayerStylePresetSaveMeta {
  const total = Math.max(0, Math.floor(styleCount));

  if (total === 0) {
    return {
      ariaLabel: 'Add a layer effect before saving an FX preset',
      disabled: true,
      tooltip: 'Add a layer effect before saving a reusable FX preset',
    };
  }

  const count = layerStyleCountLabel(total);

  return {
    ariaLabel: 'Save ' + count + ' as an FX preset',
    disabled: false,
    tooltip: 'Save ' + count + ' from this layer as a reusable FX preset',
  };
}

export function filterLayerStylePresets<TPreset extends LayerStylePresetSearchPreset>(
  presets: readonly TPreset[],
  query: string,
): TPreset[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return [...presets];
  }

  return presets.filter((preset) => matchesLayerStylePreset(preset, normalizedQuery));
}

export function layerStylePresetSearchEmptyState(query: string): LayerStylePresetSearchEmptyState | null {
  const trimmed = query.trim();

  if (!trimmed) {
    return null;
  }

  return {
    actionLabel: 'Clear search',
    body: 'No layer effects presets match “' + trimmed + '”. Clear search to show every FX preset.',
    title: 'No matching FX presets',
  };
}

export function layerStyleStackToggleMeta(layerName: string, styleCount: number, enabledStyleCount: number): LayerStyleStackToggleMeta {
  const total = Math.max(0, Math.floor(styleCount));
  const enabled = Math.min(total, Math.max(0, Math.floor(enabledStyleCount)));
  const disabled = total - enabled;

  if (total === 0) {
    return {
      active: false,
      ariaLabel: 'No layer effects to bypass on ' + layerName,
      nextEnabled: true,
      tooltip: 'No layer effects to bypass on ' + layerName,
    };
  }

  if (enabled === total) {
    const count = layerStyleCountLabel(total);

    return {
      active: false,
      ariaLabel: 'Bypass ' + count + ' on ' + layerName,
      nextEnabled: false,
      tooltip: 'Bypass all ' + count + ' on ' + layerName,
    };
  }

  if (enabled === 0) {
    const count = layerStyleCountLabel(total);

    return {
      active: true,
      ariaLabel: 'Enable ' + count + ' on ' + layerName,
      nextEnabled: true,
      tooltip: 'Enable all ' + count + ' on ' + layerName,
    };
  }

  const count = layerStyleCountLabel(disabled);

  return {
    active: true,
    ariaLabel: 'Enable ' + count + ' on ' + layerName,
    nextEnabled: true,
    tooltip: 'Enable ' + count + ' on ' + layerName,
  };
}

export function firstLayerStyleOption(options: readonly LayerStyleAddOption[]): LayerStyleAddOption | null {
  return options[0] ?? null;
}

export function adjacentLayerStyleOption(
  options: readonly LayerStyleAddOption[],
  activeType: LayerStyleType | null,
  direction: -1 | 1,
): LayerStyleAddOption | null {
  if (options.length === 0) {
    return null;
  }

  const activeIndex = activeType ? options.findIndex((option) => option.type === activeType) : -1;

  if (activeIndex === -1) {
    return direction > 0 ? (options[0] ?? null) : (options[options.length - 1] ?? null);
  }

  const nextIndex = (activeIndex + direction + options.length) % options.length;
  return options[nextIndex] ?? null;
}

/**
 * One coalesce key per layer style, parameter, and gesture start. Every write inside one drag
 * shares it so the history collapses to a single entry; a new gesture gets a new key and
 * therefore a new entry. Mirrors `blendIfCoalesceKey`, which solved the same problem for the
 * Blend If bands.
 */
export function layerStyleParamCoalesceKey(styleId: string, param: string, gestureId: number): string {
  return `layer-style-param:${styleId}:${param}:${gestureId.toString()}`;
}
