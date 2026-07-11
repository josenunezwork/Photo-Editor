import { BLEND_MODE_GROUPS, LEGACY_BLEND_MODE_GROUPS } from '@/engine/blendModes';
import type { LayerType } from '@/model/types';

export interface BlendModeOption {
  label: string;
  value: string;
}

export interface BlendModeOptionGroup {
  label: string;
  options: BlendModeOption[];
}

function includeModeForLayerType(modeId: string, layerType: LayerType | null): boolean {
  if (layerType === 'adjustment') {
    // Adjustment layers currently mix their effected backdrop at layer
    // opacity; the compositor does not apply raster/group blend math here.
    return modeId === 'normal';
  }

  return layerType === 'group' || modeId !== 'pass-through';
}

export function blendModeOptionGroupsForLayerType(layerType: LayerType | null): BlendModeOptionGroup[] {
  return [...BLEND_MODE_GROUPS, ...LEGACY_BLEND_MODE_GROUPS]
    .map((group) => ({
      label: group.label,
      options: group.modes
        .filter((mode) => includeModeForLayerType(mode.id, layerType))
        .map((mode) => ({ value: mode.id, label: mode.label })),
    }))
    .filter((group) => group.options.length > 0);
}
