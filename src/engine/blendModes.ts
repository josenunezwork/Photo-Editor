import type { BlendMode } from '@/model/types';

export type BlendFamily = 'default' | 'legacy';
export type BlendGroup =
  | 'normal'
  | 'darken'
  | 'lighten'
  | 'contrast'
  | 'inversion'
  | 'component'
  | 'lch'
  | 'group';

export type BlendSpace = 0 | 1 | 2;

export const BLEND_F = {
  NORMAL: 0,
  DISSOLVE: 1,
  MULTIPLY: 2,
  SCREEN: 3,
  OVERLAY: 4,
  DIFFERENCE: 5,
  EXCLUSION: 6,
  ADDITION: 7,
  SUBTRACT: 8,
  DARKEN: 9,
  LIGHTEN: 10,
  DIVIDE: 11,
  DODGE: 12,
  BURN: 13,
  HARD_LIGHT: 14,
  SOFT_LIGHT: 15,
  GRAIN_EXTRACT: 16,
  GRAIN_MERGE: 17,
  LINEAR_BURN: 18,
  VIVID_LIGHT: 19,
  LINEAR_LIGHT: 20,
  PIN_LIGHT: 21,
  HARD_MIX: 22,
  HSV_HUE: 23,
  HSV_SATURATION: 24,
  HSL_COLOR: 25,
  HSV_VALUE: 26,
  LUMINANCE: 27,
  LCH_HUE: 28,
  LCH_CHROMA: 29,
  LCH_COLOR: 30,
  LCH_LIGHTNESS: 31,
  ERASE: 32,
  LUMA_DARKEN: 33,
  LUMA_LIGHTEN: 34,
  MERGE: 35,
  SPLIT: 36,
  ANTI_ERASE: 37,
  COLOR_ERASE: 38,
} as const;

export interface BlendModeDefinition {
  id: BlendMode;
  label: string;
  family: BlendFamily;
  group: BlendGroup;
  blendSpace: BlendSpace;
  compositeAtop: boolean;
  fIndex: number;
  clampBlend: boolean;
}

type ModeSeed = Omit<BlendModeDefinition, 'family'>;

const defaultModes: ModeSeed[] = [
  { id: 'normal', label: 'Normal', group: 'normal', blendSpace: 0, compositeAtop: false, fIndex: BLEND_F.NORMAL, clampBlend: false },
  { id: 'dissolve', label: 'Dissolve', group: 'normal', blendSpace: 0, compositeAtop: false, fIndex: BLEND_F.DISSOLVE, clampBlend: false },
  // Color erase is GIMP's subtractive color-removal mode. It is Default-only in this registry;
  // the shader fuses its blend + subtractive CLIP_TO_BACKDROP stages before ordinary family /
  // blend-space mixing, so blendSpace/compositeAtop/clampBlend are inert and there is no legacy twin.
  { id: 'color-erase', label: 'Color Erase', group: 'normal', blendSpace: 0, compositeAtop: false, fIndex: BLEND_F.COLOR_ERASE, clampBlend: false },
  // Erase is a structural mode: the layer's coverage removes backdrop alpha (color passes through).
  // It is family-independent in GIMP, so it has no legacy twin; the shader intercepts fIndex ERASE
  // before any blend-space / composite mixing, making blendSpace/compositeAtop/clampBlend inert here.
  { id: 'erase', label: 'Erase', group: 'normal', blendSpace: 0, compositeAtop: false, fIndex: BLEND_F.ERASE, clampBlend: false },
  // Merge / Split / Anti-erase are GIMP's remaining structural (alpha-only, family-independent)
  // modes. Like Erase, the shader intercepts their fIndex before any blend-space / composite mixing,
  // so blendSpace / compositeAtop / clampBlend are inert and there is no legacy twin. They live in the
  // Normal group next to Erase. Formulas follow GIMP's gimp:merge / gimp:split / gimp:anti-erase ops.
  { id: 'merge', label: 'Merge', group: 'normal', blendSpace: 0, compositeAtop: false, fIndex: BLEND_F.MERGE, clampBlend: false },
  { id: 'split', label: 'Split', group: 'normal', blendSpace: 0, compositeAtop: false, fIndex: BLEND_F.SPLIT, clampBlend: false },
  { id: 'anti-erase', label: 'Anti-erase', group: 'normal', blendSpace: 0, compositeAtop: false, fIndex: BLEND_F.ANTI_ERASE, clampBlend: false },
  { id: 'multiply', label: 'Multiply', group: 'darken', blendSpace: 0, compositeAtop: true, fIndex: BLEND_F.MULTIPLY, clampBlend: false },
  { id: 'color-burn', label: 'Burn', group: 'darken', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.BURN, clampBlend: false },
  { id: 'linear-burn', label: 'Linear Burn', group: 'darken', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.LINEAR_BURN, clampBlend: true },
  { id: 'darken', label: 'Darken', group: 'darken', blendSpace: 0, compositeAtop: true, fIndex: BLEND_F.DARKEN, clampBlend: false },
  { id: 'luma-darken', label: 'Luma Darken', group: 'darken', blendSpace: 0, compositeAtop: true, fIndex: BLEND_F.LUMA_DARKEN, clampBlend: false },
  { id: 'screen', label: 'Screen', group: 'lighten', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.SCREEN, clampBlend: false },
  { id: 'color-dodge', label: 'Dodge', group: 'lighten', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.DODGE, clampBlend: false },
  { id: 'addition', label: 'Addition', group: 'lighten', blendSpace: 0, compositeAtop: true, fIndex: BLEND_F.ADDITION, clampBlend: true },
  { id: 'lighten', label: 'Lighten', group: 'lighten', blendSpace: 0, compositeAtop: true, fIndex: BLEND_F.LIGHTEN, clampBlend: false },
  { id: 'luma-lighten', label: 'Luma Lighten', group: 'lighten', blendSpace: 0, compositeAtop: true, fIndex: BLEND_F.LUMA_LIGHTEN, clampBlend: false },
  { id: 'overlay', label: 'Overlay', group: 'contrast', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.OVERLAY, clampBlend: false },
  { id: 'soft-light', label: 'Soft Light', group: 'contrast', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.SOFT_LIGHT, clampBlend: false },
  { id: 'hard-light', label: 'Hard Light', group: 'contrast', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.HARD_LIGHT, clampBlend: false },
  { id: 'vivid-light', label: 'Vivid Light', group: 'contrast', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.VIVID_LIGHT, clampBlend: false },
  { id: 'linear-light', label: 'Linear Light', group: 'contrast', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.LINEAR_LIGHT, clampBlend: false },
  { id: 'pin-light', label: 'Pin Light', group: 'contrast', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.PIN_LIGHT, clampBlend: false },
  { id: 'hard-mix', label: 'Hard Mix', group: 'contrast', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.HARD_MIX, clampBlend: false },
  { id: 'difference', label: 'Difference', group: 'inversion', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.DIFFERENCE, clampBlend: false },
  { id: 'exclusion', label: 'Exclusion', group: 'inversion', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.EXCLUSION, clampBlend: false },
  { id: 'subtract', label: 'Subtract', group: 'inversion', blendSpace: 0, compositeAtop: true, fIndex: BLEND_F.SUBTRACT, clampBlend: true },
  { id: 'grain-extract', label: 'Grain Extract', group: 'inversion', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.GRAIN_EXTRACT, clampBlend: true },
  { id: 'grain-merge', label: 'Grain Merge', group: 'inversion', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.GRAIN_MERGE, clampBlend: true },
  { id: 'divide', label: 'Divide', group: 'inversion', blendSpace: 0, compositeAtop: true, fIndex: BLEND_F.DIVIDE, clampBlend: false },
  { id: 'hue', label: 'Hue', group: 'component', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.HSV_HUE, clampBlend: false },
  { id: 'saturation', label: 'Saturation', group: 'component', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.HSV_SATURATION, clampBlend: false },
  { id: 'color', label: 'Color', group: 'component', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.HSL_COLOR, clampBlend: false },
  { id: 'luminosity', label: 'Luminosity / Value', group: 'component', blendSpace: 1, compositeAtop: true, fIndex: BLEND_F.HSV_VALUE, clampBlend: false },
  { id: 'luminance', label: 'Luminance', group: 'component', blendSpace: 0, compositeAtop: true, fIndex: BLEND_F.LUMINANCE, clampBlend: false },
  { id: 'lch-hue', label: 'LCh Hue', group: 'lch', blendSpace: 2, compositeAtop: true, fIndex: BLEND_F.LCH_HUE, clampBlend: false },
  { id: 'lch-chroma', label: 'LCh Chroma', group: 'lch', blendSpace: 2, compositeAtop: true, fIndex: BLEND_F.LCH_CHROMA, clampBlend: false },
  { id: 'lch-color', label: 'LCh Color', group: 'lch', blendSpace: 2, compositeAtop: true, fIndex: BLEND_F.LCH_COLOR, clampBlend: false },
  { id: 'lch-lightness', label: 'LCh Lightness', group: 'lch', blendSpace: 2, compositeAtop: true, fIndex: BLEND_F.LCH_LIGHTNESS, clampBlend: false },
  { id: 'pass-through', label: 'Pass-through', group: 'group', blendSpace: 0, compositeAtop: false, fIndex: BLEND_F.NORMAL, clampBlend: false },
];

const legacySeeds: Array<{ source: BlendMode; id: BlendMode; label: string; fIndex?: number }> = [
  { source: 'normal', id: 'legacy-normal', label: 'Classic Normal' },
  { source: 'dissolve', id: 'legacy-dissolve', label: 'Classic Dissolve' },
  { source: 'multiply', id: 'legacy-multiply', label: 'Classic Multiply' },
  { source: 'screen', id: 'legacy-screen', label: 'Classic Screen' },
  { source: 'overlay', id: 'legacy-overlay', label: 'Classic Overlay', fIndex: BLEND_F.SOFT_LIGHT },
  { source: 'darken', id: 'legacy-darken', label: 'Classic Darken' },
  { source: 'lighten', id: 'legacy-lighten', label: 'Classic Lighten' },
  { source: 'color-dodge', id: 'legacy-color-dodge', label: 'Classic Dodge' },
  { source: 'color-burn', id: 'legacy-color-burn', label: 'Classic Burn' },
  { source: 'hard-light', id: 'legacy-hard-light', label: 'Classic Hard Light' },
  { source: 'soft-light', id: 'legacy-soft-light', label: 'Classic Soft Light' },
  { source: 'difference', id: 'legacy-difference', label: 'Classic Difference' },
  { source: 'hue', id: 'legacy-hue', label: 'Classic Hue' },
  { source: 'saturation', id: 'legacy-saturation', label: 'Classic Saturation' },
  { source: 'color', id: 'legacy-color', label: 'Classic Color' },
  { source: 'luminosity', id: 'legacy-luminosity', label: 'Classic Luminosity / Value' },
  { source: 'addition', id: 'legacy-addition', label: 'Classic Addition' },
  { source: 'subtract', id: 'legacy-subtract', label: 'Classic Subtract' },
  { source: 'grain-extract', id: 'legacy-grain-extract', label: 'Classic Grain Extract' },
  { source: 'grain-merge', id: 'legacy-grain-merge', label: 'Classic Grain Merge' },
  { source: 'divide', id: 'legacy-divide', label: 'Classic Divide' },
];

const defaultDefinitions: BlendModeDefinition[] = defaultModes.map((mode) => ({ ...mode, family: 'default' }));
const defaultById = new Map(defaultDefinitions.map((mode) => [mode.id, mode]));

const legacyDefinitions: BlendModeDefinition[] = legacySeeds.map((seed) => {
  const source = defaultById.get(seed.source);

  if (!source) {
    throw new Error(`Missing legacy blend source "${seed.source}".`);
  }

  return {
    ...source,
    id: seed.id,
    label: seed.label,
    family: 'legacy',
    blendSpace: 1,
    fIndex: seed.fIndex ?? source.fIndex,
    clampBlend: true,
  };
});

export const BLEND_MODES: BlendModeDefinition[] = [...defaultDefinitions, ...legacyDefinitions];

const blendModeMap = new Map<BlendMode, BlendModeDefinition>(
  BLEND_MODES.map((mode) => [mode.id, mode]),
);

export function getBlendModeDefinition(id: BlendMode): BlendModeDefinition {
  return blendModeMap.get(id) ?? blendModeMap.get('normal')!;
}

export const BLEND_MODE_GROUP_LABELS: Record<BlendGroup, string> = {
  normal: 'Normal',
  darken: 'Darken',
  lighten: 'Lighten',
  contrast: 'Contrast',
  inversion: 'Inversion',
  component: 'Component',
  lch: 'LCh',
  group: 'Group',
};

const uiOrder: BlendGroup[] = ['normal', 'darken', 'lighten', 'contrast', 'inversion', 'component', 'lch', 'group'];

export const BLEND_MODE_GROUPS = uiOrder.map((group) => ({
  group,
  label: BLEND_MODE_GROUP_LABELS[group],
  modes: BLEND_MODES.filter((mode) => mode.family === 'default' && mode.group === group),
}));

export const LEGACY_BLEND_MODE_GROUPS = uiOrder
  .map((group) => ({
    group,
    label: `Legacy ${BLEND_MODE_GROUP_LABELS[group]}`,
    modes: BLEND_MODES.filter((mode) => mode.family === 'legacy' && mode.group === group),
  }))
  .filter((entry) => entry.modes.length > 0);

/** The modes a brush paints with, in the order of its menu. The place in this list is the `uBlendMode` that `paintBlendGLSL` reads. */
const PAINT_BLEND_MODES: readonly BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'color', 'luminosity'];

/** Every mode a brush does not have paints its colour straight (0). */
export function paintBlendModeIndex(mode: BlendMode): number {
  return Math.max(0, PAINT_BLEND_MODES.indexOf(mode));
}
