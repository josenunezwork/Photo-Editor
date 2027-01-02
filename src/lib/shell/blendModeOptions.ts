import { BLEND_F, BLEND_MODES, type BlendGroup, type BlendModeDefinition } from '@/engine/blendModes';
import type { LayerType } from '@/model/types';

export interface BlendModeOption {
  label: string;
  value: string;
}

export interface BlendModeOptionGroup {
  label: string;
  options: BlendModeOption[];
  /** Rarely wanted: a list shows it closed under its title. */
  folded?: boolean;
}

function includeModeForLayerType(modeId: string, layerType: LayerType | null): boolean {
  if (layerType === 'adjustment') {
    // Adjustment layers currently mix their effected backdrop at layer
    // opacity; the compositor does not apply raster/group blend math here.
    return modeId === 'normal';
  }

  return layerType === 'group' || modeId !== 'pass-through';
}

const inGroups = (...groups: BlendGroup[]) => ({ family, fIndex, group }: BlendModeDefinition) =>
  family === 'default' && groups.includes(group) && !CUTS.has(fIndex);
/** These change what is transparent, not the colours, so they stand apart from the everyday modes. */
const CUTS = new Set<number>([BLEND_F.COLOR_ERASE, BLEND_F.ERASE, BLEND_F.MERGE, BLEND_F.SPLIT, BLEND_F.ANTI_ERASE]);

/** The list's families in the order people reach for them; the blend mode keys step through the same order. */
const FAMILIES: ReadonlyArray<{ label: string; holds: (mode: BlendModeDefinition) => boolean; folded?: true }> = [
  { label: 'Normal', holds: inGroups('normal', 'group') },
  { label: 'Darken', holds: inGroups('darken') },
  { label: 'Lighten', holds: inGroups('lighten') },
  { label: 'Contrast', holds: inGroups('contrast') },
  { label: 'Compare', holds: inGroups('inversion') },
  { label: 'Color', holds: inGroups('component', 'lch') },
  { label: 'Transparency', holds: ({ family, fIndex }) => family === 'default' && CUTS.has(fIndex) },
  { label: 'Classic', holds: ({ family }) => family === 'legacy', folded: true },
];

export function blendModeOptionGroupsForLayerType(layerType: LayerType | null): BlendModeOptionGroup[] {
  return FAMILIES
    .map(({ folded, holds, label }) => ({
      label,
      ...(folded ? { folded } : {}),
      options: BLEND_MODES
        .filter((mode) => holds(mode) && includeModeForLayerType(mode.id, layerType))
        .map((mode) => ({ value: mode.id, label: mode.label })),
    }))
    .filter((group) => group.options.length > 0);
}
