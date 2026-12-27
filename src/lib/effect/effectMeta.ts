import { isSupportedOpPresetNode } from '@/engine/ops/presets';
import { getOpDefinition, opDisplayLabel } from '@/engine/ops/registry';
import { countNoun } from '@/lib/shell/copyFormat';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import { measuredOnPhotoLabel } from './measuredOnPhoto';

export interface EffectQuickStartOption {
  category: string;
  label: string;
  type: AdjustmentOpType;
}

export interface EffectStackToggleMeta {
  active: boolean;
  ariaLabel: string;
  nextEnabled: boolean;
  tooltip: string;
}

export interface EffectPresetSaveMeta {
  ariaLabel: string;
  disabled: boolean;
  tooltip: string;
}

export interface EffectPresetSearchEmptyState {
  actionLabel: string;
  body: string;
  title: string;
}

export interface EffectPresetSearchPreset {
  label: string;
  nodes: readonly { type: AdjustmentOpType }[];
}

export const EMPTY_EFFECT_QUICK_START_TYPES = ['brightness-contrast', 'levels', 'curves'] as const satisfies AdjustmentOpType[];

function effectCountLabel(count: number): string {
  return countNoun(count, 'effect');
}

function adjustmentCountLabel(count: number): string {
  return countNoun(count, 'adjustment');
}

/** "all 3 adjustments", but "1 adjustment". */
function allOf(count: number): string {
  return count > 1 ? 'all ' : '';
}

function matchesEffectPreset(preset: EffectPresetSearchPreset, normalizedQuery: string): boolean {
  if (preset.label.toLowerCase().includes(normalizedQuery)) {
    return true;
  }

  const nodeCount = Math.max(0, Math.floor(preset.nodes.length));
  const countTerms = [
    nodeCount.toString(),
    nodeCount.toString() + ' node',
    nodeCount.toString() + ' nodes',
    'look',
    'preset',
  ];

  if (countTerms.some((term) => term.includes(normalizedQuery))) {
    return true;
  }

  return preset.nodes.some((node) => {
    if (!isSupportedOpPresetNode(node)) {
      return false;
    }

    const definition = getOpDefinition(node.type);
    const terms = [node.type, definition.label, definition.category];

    return terms.some((term) => term.toLowerCase().includes(normalizedQuery));
  });
}

export function effectOpacityPercent(node: Pick<AdjustmentNode, 'opacity'>): number {
  return Math.round((node.opacity ?? 1) * 100);
}

export function effectRowMetaText(node: AdjustmentNode): string {
  const definition = getOpDefinition(node.type);
  // "Channel Mixer" alone does not tell a person who pressed Auto White Balance what it is.
  const parts: string[] = [measuredOnPhotoLabel(node) ?? definition.category];
  const percent = effectOpacityPercent(node);

  // Full strength is the ordinary case, so the row only mentions a faded adjustment.
  if (percent !== 100) {
    parts.push(percent.toString() + '%');
  }

  if (!node.enabled) {
    parts.push('Hidden');
  }

  return parts.join(' · ');
}

export function effectStackToggleMeta(layerName: string, effectCount: number, enabledEffectCount: number): EffectStackToggleMeta {
  const total = Math.max(0, Math.floor(effectCount));
  const enabled = Math.min(total, Math.max(0, Math.floor(enabledEffectCount)));
  const disabled = total - enabled;

  if (total === 0) {
    return {
      active: false,
      ariaLabel: 'No adjustments to hide on ' + layerName,
      nextEnabled: true,
      tooltip: 'No adjustments to hide on ' + layerName,
    };
  }

  if (enabled === total) {
    const count = adjustmentCountLabel(total);

    return {
      active: false,
      ariaLabel: 'Hide ' + count + ' on ' + layerName,
      nextEnabled: false,
      tooltip: 'Hide ' + allOf(total) + count + ' on ' + layerName,
    };
  }

  if (enabled === 0) {
    const count = adjustmentCountLabel(total);

    return {
      active: true,
      ariaLabel: 'Show ' + count + ' on ' + layerName,
      nextEnabled: true,
      tooltip: 'Show ' + allOf(total) + count + ' on ' + layerName,
    };
  }

  const count = adjustmentCountLabel(disabled);

  return {
    active: true,
    ariaLabel: 'Show ' + count + ' on ' + layerName,
    nextEnabled: true,
    tooltip: 'Show ' + count + ' on ' + layerName,
  };
}

export function effectPresetSaveMeta(
  effectCount: number,
  supportedCount: number = effectCount,
  groupLayer = false,
): EffectPresetSaveMeta {
  const total = Math.max(0, Math.floor(effectCount));
  const supported = Math.max(0, Math.min(total, Math.floor(supportedCount)));

  if (groupLayer) {
    return {
      ariaLabel: 'Group effects cannot be saved as a look',
      disabled: true,
      tooltip: 'Group effects cannot be saved as a reusable look',
    };
  }

  if (total === 0) {
    return {
      ariaLabel: 'Add an effect before saving a look',
      disabled: true,
      tooltip: 'Add an effect before saving a reusable look',
    };
  }

  if (supported === 0) {
    return {
      ariaLabel: 'No effects on this layer can be saved as a look',
      disabled: true,
      tooltip: 'LUT files, Smooth Skin and unsupported effects cannot be saved in a reusable look',
    };
  }

  const count = effectCountLabel(supported);
  const excluded = total - supported;

  return {
    ariaLabel: 'Save ' + count + ' as a look',
    disabled: false,
    tooltip: 'Save ' + count + ' from this layer as a reusable look'
      + (excluded > 0 ? '; ' + effectCountLabel(excluded) + ' excluded' : ''),
  };
}

export function filterEffectPresets<TPreset extends EffectPresetSearchPreset>(
  presets: readonly TPreset[],
  query: string,
): TPreset[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return [...presets];
  }

  return presets.filter((preset) => matchesEffectPreset(preset, normalizedQuery));
}

export function effectPresetSearchEmptyState(query: string): EffectPresetSearchEmptyState | null {
  const trimmed = query.trim();

  if (!trimmed) {
    return null;
  }

  return {
    actionLabel: 'Clear Search',
    body: 'No looks match “' + trimmed + '”.',
    title: 'No matching looks',
  };
}

export function emptyEffectQuickStartOptions(): EffectQuickStartOption[] {
  return EMPTY_EFFECT_QUICK_START_TYPES.map((type) => {
    const definition = getOpDefinition(type);

    return {
      category: definition.category,
      label: opDisplayLabel(definition.type),
      type,
    };
  });
}
