import type { Layer } from '@/model/Layer';
import type { MaskFill } from '@/model/EditorValueTypes';

export const LAYER_MASK_TARGET_COPY = {
  backdrop: 'Visible layers below can show through the mask. Hide them to check transparency.',
  editingMask: 'Editing Mask',
  editingPixels: 'Editing Pixels',
  fromSelection: 'Mask from Selection',
} as const;

export function hasVisibleLayerBelowMask(layers: readonly Layer[], maskedLayer: Layer): boolean {
  if (!maskedLayer.hasMask || !maskedLayer.maskEnabled || maskedLayer.type === 'adjustment') return false;

  const children = new Map<string | null, Layer[]>();
  for (const layer of layers) {
    const siblings = children.get(layer.parentId);
    if (siblings) siblings.push(layer);
    else children.set(layer.parentId, [layer]);
  }

  let belowMask = false;
  // The canvas draws collapsed groups too. Use stack order and visibility, which
  // stay the same when the panel collapses or filters a row.
  function visit(parentId: string | null): boolean {
    const siblings = children.get(parentId) ?? [];
    for (let index = siblings.length - 1; index >= 0; index -= 1) {
      const layer = siblings[index]!;
      if (!layer.visible || layer.opacity <= 0) continue;
      if (layer.id === maskedLayer.id) {
        belowMask = true;
        continue;
      }
      if (belowMask && layer.type === 'raster' && !layer.clipToBelow) return true;
      if (layer.type === 'group' && visit(layer.id)) return true;
    }
    return false;
  }

  return visit(null);
}

export interface LayerMaskCreateOption {
  disabled: boolean;
  disabledReason?: string;
  fill: MaskFill;
  label: string;
}

export function canCreateLayerMask(layer: Pick<Layer, 'hasMask'> | null): boolean {
  return Boolean(layer && !layer.hasMask);
}

export const LAYER_MASK_APPLY_LOCKED_REASON = 'Unlock the layer first';

export function layerMaskApplyDisabledReason(layer: Layer | null | undefined): string | undefined {
  if (!layer) return 'Select a layer first';
  if (!layer.hasMask) return 'Add a layer mask first';
  if (layer.type !== 'raster') return 'Select a raster layer with a mask first';
  if (layer.locked) return LAYER_MASK_APPLY_LOCKED_REASON;
  return undefined;
}

export function layerMaskCreateOptions(
  layer: Pick<Layer, 'hasMask'> | null,
  hasSelection: boolean,
): LayerMaskCreateOption[] {
  const baseDisabledReason = !layer
    ? 'Select a layer first'
    : layer.hasMask
      ? 'Active layer already has a mask'
      : undefined;
  const option = (fill: MaskFill, label: string, disabledReason: string | undefined): LayerMaskCreateOption => ({
    fill,
    label,
    disabled: disabledReason !== undefined,
    ...(disabledReason ? { disabledReason } : {}),
  });
  const selectionDisabledReason = baseDisabledReason ?? (hasSelection ? undefined : 'Make a selection first');

  return [
    option('white', 'Reveal All', baseDisabledReason),
    option('black', 'Hide All', baseDisabledReason),
    option('selection', 'Reveal Selection', selectionDisabledReason),
    option('selection-inverted', 'Hide Selection', selectionDisabledReason),
  ];
}
