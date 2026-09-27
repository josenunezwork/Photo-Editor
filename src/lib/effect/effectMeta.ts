import { isSupportedOpPresetNode } from '@/engine/ops/presets';
import { getOpDefinition } from '@/engine/ops/registry';
import { countNoun } from '@/lib/shell/copyFormat';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';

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
  return countNoun(count, 'effect node');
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
  const parts = [definition.category, effectOpacityPercent(node).toString() + '%'];

  if (!node.enabled) {
    parts.push('Disabled');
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
      ariaLabel: 'No effect nodes to bypass on ' + layerName,
      nextEnabled: true,
      tooltip: 'No effect nodes to bypass on ' + layerName,
    };
  }

  if (enabled === total) {
    const count = effectCountLabel(total);

    return {
      active: false,
      ariaLabel: 'Bypass ' + count + ' on ' + layerName,
      nextEnabled: false,
      tooltip: 'Bypass all ' + count + ' on ' + layerName,
    };
  }

  if (enabled === 0) {
    const count = effectCountLabel(total);

    return {
      active: true,
      ariaLabel: 'Enable ' + count + ' on ' + layerName,
      nextEnabled: true,
      tooltip: 'Enable all ' + count + ' on ' + layerName,
    };
  }

  const count = effectCountLabel(disabled);

  return {
    active: true,
    ariaLabel: 'Enable ' + count + ' on ' + layerName,
    nextEnabled: true,
    tooltip: 'Enable ' + count + ' on ' + layerName,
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
      ariaLabel: 'Group effects cannot be saved as a look preset',
      disabled: true,
      tooltip: 'Group effects cannot be saved as a reusable look preset',
    };
  }

  if (total === 0) {
    return {
      ariaLabel: 'Add an effect before saving a look preset',
      disabled: true,
      tooltip: 'Add an effect before saving a reusable look preset',
    };
  }

  if (supported === 0) {
    return {
      ariaLabel: 'No effects on this layer can be saved as a look preset',
      disabled: true,
      tooltip: '3D LUTs and unsupported effects cannot be saved in a reusable look preset',
    };
  }

  const count = effectCountLabel(supported);
  const excluded = total - supported;

  return {
    ariaLabel: 'Save ' + count + ' as a look preset',
    disabled: false,
    tooltip: 'Save ' + count + ' from this layer as a reusable look preset'
      + (excluded > 0 ? '; ' + effectCountLabel(excluded) + ' excluded' : ''),
  };
}

export function effectPresetSaveDescription(supportedCount: number, excludedCount: number): string {
  if (supportedCount === 0) {
    return excludedCount === 0
      ? 'Add an effect before saving a reusable look preset.'
      : 'No effects on this layer can be saved as a reusable look preset. 3D LUTs and unsupported effects cannot be included.';
  }

  const saved = countNoun(supportedCount, 'non-destructive adjustment node');
  const description = 'Saves ' + saved + ' as a reusable preset.';
  if (excludedCount === 0) return description;

  return description + ' ' + effectCountLabel(excludedCount)
    + (excludedCount === 1 ? ' is' : ' are')
    + ' excluded because 3D LUTs and unsupported effects cannot be included in a look preset.';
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
    actionLabel: 'Clear search',
    body: 'No look presets match “' + trimmed + '”. Clear search to show every look preset.',
    title: 'No matching looks',
  };
}

export function emptyEffectQuickStartOptions(): EffectQuickStartOption[] {
  return EMPTY_EFFECT_QUICK_START_TYPES.map((type) => {
    const definition = getOpDefinition(type);

    return {
      category: definition.category,
      label: definition.label,
      type,
    };
  });
}
