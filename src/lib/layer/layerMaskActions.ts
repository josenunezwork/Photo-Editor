import type { Layer } from '@/model/Layer';
import type { MaskFill } from '@/model/EditorValueTypes';

export interface LayerMaskCreateOption {
  disabled: boolean;
  disabledReason?: string;
  fill: MaskFill;
  label: string;
}

export function canCreateLayerMask(layer: Pick<Layer, 'hasMask'> | null): boolean {
  return Boolean(layer && !layer.hasMask);
}

export function layerMaskCreateOptions(
  layer: Pick<Layer, 'hasMask'> | null,
  hasSelection: boolean,
): LayerMaskCreateOption[] {
  const canCreate = canCreateLayerMask(layer);
  const baseDisabledReason = !layer
    ? 'Select a layer first'
    : layer.hasMask
      ? 'Active layer already has a mask'
      : undefined;
  const baseOption = (fill: MaskFill, label: string): LayerMaskCreateOption => ({
    fill,
    label,
    disabled: !canCreate,
    ...(baseDisabledReason ? { disabledReason: baseDisabledReason } : {}),
  });

  return [
    baseOption('white', 'Reveal All'),
    baseOption('black', 'Hide All'),
    {
      fill: 'selection',
      label: 'Reveal Selection',
      disabled: !canCreate || !hasSelection,
      ...(baseDisabledReason
        ? { disabledReason: baseDisabledReason }
        : !hasSelection
          ? { disabledReason: 'Make a selection first' }
          : {}),
    },
    { fill: 'selection-inverted', label: 'Hide Selection', disabled: !canCreate || !hasSelection,
      ...((baseDisabledReason || !hasSelection) ? { disabledReason: baseDisabledReason ?? 'Make a selection first' } : {}) },
  ];
}
