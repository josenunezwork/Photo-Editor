/**
 * Photoshop mixes layers in the picture's own values, this editor's everyday modes mix them in linear light. The Legacy
 * family mixes as Photoshop does, so an imported layer takes its Legacy mode where the two would look different: a soft
 * shadow in Normal would come out far too light. A solid, opaque layer keeps its everyday mode, which looks the same.
 */
import type { BlendMode as PsdBlendMode } from 'ag-psd';

import type { Layer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';

import type { ReadingLoss } from './layersLeftOut';

type Pixels = Readonly<{ width: number; height: number; data: Uint8Array }>;
export interface MixingLoss { readonly code: string; readonly message: string; readonly loses: ReadingLoss }

export const PSD_TO_EDITOR_BLEND = new Map<PsdBlendMode, BlendMode>([
  ['pass through', 'pass-through'],
  ['normal', 'normal'],
  ['dissolve', 'dissolve'],
  ['darken', 'darken'],
  ['multiply', 'multiply'],
  ['color burn', 'color-burn'],
  ['linear burn', 'linear-burn'],
  ['lighten', 'lighten'],
  ['screen', 'screen'],
  ['color dodge', 'color-dodge'],
  ['linear dodge', 'addition'],
  ['overlay', 'overlay'],
  ['soft light', 'soft-light'],
  ['hard light', 'hard-light'],
  ['vivid light', 'vivid-light'],
  ['linear light', 'linear-light'],
  ['pin light', 'pin-light'],
  ['hard mix', 'hard-mix'],
  ['difference', 'difference'],
  ['exclusion', 'exclusion'],
  ['subtract', 'subtract'],
  ['subtraction', 'subtract'],
  ['divide', 'divide'],
  ['hue', 'hue'],
  ['saturation', 'saturation'],
  ['color', 'color'],
  ['luminosity', 'luminosity'],
]);

export const EDITOR_TO_PSD_BLEND = new Map<BlendMode, PsdBlendMode>(
  [...PSD_TO_EDITOR_BLEND.entries()]
    .filter(([psd]) => psd !== 'subtraction')
    .map(([psd, editor]) => [editor, psd]),
);

/** These differ even between two solid layers. */
const ALWAYS: ReadonlyMap<BlendMode, BlendMode> = new Map([
  ['multiply', 'legacy-multiply'], ['addition', 'legacy-addition'], ['subtract', 'legacy-subtract'],
]);
/** `legacy-overlay` is missing on purpose: it is drawn as Soft Light. */
const WHEN_SEE_THROUGH: ReadonlyMap<BlendMode, BlendMode> = new Map([
  ['normal', 'legacy-normal'], ['dissolve', 'dissolve'], ['pass-through', 'pass-through'], ['darken', 'legacy-darken'], ['lighten', 'legacy-lighten'],
  ['screen', 'legacy-screen'], ['color-dodge', 'legacy-color-dodge'], ['color-burn', 'legacy-color-burn'], ['hard-light', 'legacy-hard-light'],
  ['soft-light', 'legacy-soft-light'], ['difference', 'legacy-difference'], ['divide', 'legacy-divide'], ...ALWAYS,
]);
/** Photoshop reads these from its own lightness, this editor from the largest channel. */
const OTHER_FORMULA: ReadonlySet<BlendMode> = new Set(['hue', 'saturation', 'color', 'luminosity']);
const NEEDS_NOTHING_BELOW: ReadonlySet<BlendMode> = new Set(['normal', 'legacy-normal', 'dissolve', 'pass-through']);

const photoshopTwins: ReadonlySet<BlendMode> = new Set([...ALWAYS.values(), ...WHEN_SEE_THROUGH.values()]);

/** Written to a Photoshop file, this mode looks as it does here. */
export const isPhotoshopMixing = (mode: BlendMode): boolean => mode.startsWith('legacy-') && photoshopTwins.has(mode);

/** More of it is half see-through than the smoothed edge of a cutout: a shadow, a glow, a gradient. */
export function isSoft(data: ArrayLike<number>, first: number, step: number, full: number): boolean {
  let painted = 0, soft = 0;
  for (let at = first; at < data.length; at += step) {
    const share = data[at]!;
    if (share === 0) continue;
    painted += 1;
    if (share < full) soft += 1;
  }
  return soft * 10 > painted;
}

/** `mask` holds shares from 0 to 1. */
export function photoshopMixing(mode: BlendMode, opacity: number, pixels: Pixels | null, mask: Float32Array | null): { readonly mode: BlendMode; readonly loss?: MixingLoss } {
  if (OTHER_FORMULA.has(mode)) {
    return { mode, loss: { code: 'color-blend-approximated', message: 'Photoshop weighs colors differently in this blend mode, so the layer can look different.', loses: 'look' } };
  }
  const always = ALWAYS.get(mode);
  if (always) return { mode: always };
  if (opacity >= 1 && !(pixels && isSoft(pixels.data, 3, 4, 255)) && !(mask && isSoft(mask, 0, 1, 1))) return { mode };
  const twin = WHEN_SEE_THROUGH.get(mode);
  return twin ? { mode: twin } : { mode, loss: { code: 'see-through-blend-approximated', message: 'Photoshop mixes see-through layers differently in this blend mode, so the layer can look different.', loses: 'look' } };
}

/** Pixels where they lie in the picture. */
export interface PlacedPixels extends Pixels { readonly x: number; readonly y: number }

export const placedPixels = ({ offset }: Layer, { data, height, width }: Pixels): PlacedPixels => ({ x: Math.round(offset.x), y: Math.round(offset.y), width, height, data });

/** Whether every painted pixel of `part` inside the picture lies on a fully opaque pixel of one of `below`. */
function liesOn(part: PlacedPixels, below: readonly PlacedPixels[], picture: Readonly<{ width: number; height: number }>): boolean {
  const left = Math.max(0, part.x), right = Math.min(picture.width, part.x + part.width);
  for (let y = Math.max(0, part.y); y < Math.min(picture.height, part.y + part.height); y += 1) {
    const inRow = below.filter((under) => y >= under.y && y < under.y + under.height);
    for (let x = left; x < right; x += 1) {
      if (part.data[((y - part.y) * part.width + x - part.x) * 4 + 3] === 0) continue;
      if (!inRow.some((under) => x >= under.x && x < under.x + under.width && under.data[((y - under.y) * under.width + x - under.x) * 4 + 3] === 255)) return false;
    }
  }
  return true;
}

/**
 * Follows what lies below, in one group that is drawn on its own or in the whole picture. In Photoshop a layer without
 * anything below it is painted plainly; here a mode that needs something below would make it vanish.
 */
export class PhotoshopBackdrop {
  private isEmpty = true;
  private readonly below: PlacedPixels[] = [];

  constructor(private readonly picture: Readonly<{ width: number; height: number }>) {}

  /** Call it from the bottom up. `parts` is what the layer, or the group, is made of; `solid` those of them that hide what is below when painted plainly. */
  add({ blendMode: mode, clipToBelow, visible }: Layer, parts: readonly PlacedPixels[], solid: readonly PlacedPixels[]): { readonly mode: BlendMode; readonly loss?: MixingLoss } {
    if (!visible || clipToBelow || parts.length === 0) return { mode };
    const wasEmpty = this.isEmpty;
    const isFine = NEEDS_NOTHING_BELOW.has(mode) || (!wasEmpty && parts.every((part) => liesOn(part, this.below, this.picture)));
    this.isEmpty = false;
    if (wasEmpty || NEEDS_NOTHING_BELOW.has(mode)) this.below.push(...solid);
    if (isFine) return { mode };
    return wasEmpty
      ? { mode: 'legacy-normal', loss: { code: 'blend-without-backdrop', message: 'Nothing lies below this layer in its group, so its blend mode was set to Normal, which looks the same.', loses: 'editing' } }
      : { mode, loss: { code: 'blend-beyond-backdrop', message: 'Where nothing lies below this layer in its group, Photoshop shows it and this editor does not.', loses: 'look' } };
  }
}

/** Painted plainly, nothing below shows through where such a layer is opaque. */
export const hidesBelow = ({ blendIf, clipToBelow, hasMask, opacity }: Layer): boolean => opacity >= 1 && !hasMask && !clipToBelow && !blendIf;
export const isPaintedPlainly = ({ blendMode }: Layer): boolean => NEEDS_NOTHING_BELOW.has(blendMode);
