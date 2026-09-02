import type { LayerStylePreset } from '@/engine/layerStylePresets';
import type { OpPreset } from '@/engine/ops/presets';
import { getOpDefinition } from '@/engine/ops/registry';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import { textStylePresetButtonMeta, type TextStylePreset } from '@/lib/text/textStylePresets';

export interface PresetPaletteCommandMeta {
  disabledReason?: string;
  enabled: boolean;
  group: string;
  id: string;
  keywords: string;
  title: string;
}

function compactCount(count: number, singular: string, plural = singular + 's'): string {
  const safeCount = Math.max(0, Math.floor(count));
  return safeCount.toString() + ' ' + (safeCount === 1 ? singular : plural);
}

function uniqueTerms(terms: readonly string[]): string {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const term of terms) {
    const normalized = term.trim();

    if (!normalized) {
      continue;
    }

    const key = normalized.toLowerCase();

    if (!seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }

  return result.join(' ');
}

export function lookPresetPaletteCommandMeta(preset: OpPreset, canApply: boolean): PresetPaletteCommandMeta {
  const nodeTerms = preset.nodes.flatMap((node) => {
    const definition = getOpDefinition(node.type);

    return [node.type, definition.label, definition.category];
  });
  const nodeCount = compactCount(preset.nodes.length, 'node');

  return {
    disabledReason: canApply ? undefined : 'Select a non-group layer first',
    enabled: canApply,
    group: 'Look Presets',
    id: 'preset:look:' + preset.id,
    keywords: uniqueTerms([preset.label, 'look preset effect stack adjustment', nodeCount, ...nodeTerms]),
    title: 'Apply ' + preset.label + ' Look',
  };
}

export function layerStylePresetPaletteCommandMeta(preset: LayerStylePreset, canApply: boolean): PresetPaletteCommandMeta {
  const styleTerms = preset.styles.flatMap((style) => [style.type, LAYER_STYLE_LABELS[style.type]]);
  const styleCount = compactCount(preset.styles.length, 'layer effect');

  return {
    disabledReason: canApply ? undefined : 'Select a non-group layer first',
    enabled: canApply,
    group: 'Layer Effects Presets',
    id: 'preset:fx:' + preset.id,
    keywords: uniqueTerms([preset.label, 'fx layer effects style preset', styleCount, ...styleTerms]),
    title: 'Apply ' + preset.label + ' FX',
  };
}

export function textStylePresetPaletteCommandMeta(preset: TextStylePreset, canApply: boolean): PresetPaletteCommandMeta {
  const buttonMeta = textStylePresetButtonMeta(preset);

  return {
    disabledReason: canApply ? undefined : 'Select an editable text layer first',
    enabled: canApply,
    group: 'Type Style Presets',
    id: 'preset:type:' + preset.id,
    keywords: uniqueTerms([preset.label, preset.id, 'type style typography text preset', buttonMeta.ariaLabel, buttonMeta.tooltip]),
    title: 'Apply ' + preset.label + ' Type Style',
  };
}
