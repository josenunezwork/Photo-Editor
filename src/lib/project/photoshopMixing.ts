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
type Place = Pick<Layer, 'blendMode' | 'clipToBelow' | 'offset' | 'opacity' | 'visible'>;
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
function isSoft(data: ArrayLike<number>, first: number, step: number, full: number): boolean {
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

/**
 * Follows what lies below, in one group that is drawn on its own or in the whole picture. In Photoshop a layer without
 * anything below it is painted plainly; here a mode that needs something below would make it vanish.
 */
export class PhotoshopBackdrop {
  private isEmpty = true;
  private readonly solid: { x: number; y: number; right: number; bottom: number }[] = [];

  /** Call it from the bottom up. */
  add(layer: Place, size: Readonly<{ width: number; height: number }>, isSolid: () => boolean): { readonly mode: BlendMode; readonly loss?: MixingLoss } {
    const { blendMode: mode, offset: { x, y } } = layer;
    if (!layer.visible || layer.clipToBelow) return { mode };
    const right = x + size.width, bottom = y + size.height;
    const isCovered = this.solid.some((below) => below.x <= x && below.y <= y && below.right >= right && below.bottom >= bottom);
    const wasEmpty = this.isEmpty;
    this.isEmpty = false;
    if (layer.opacity >= 1 && isSolid()) this.solid.push({ x, y, right, bottom });
    if (NEEDS_NOTHING_BELOW.has(mode) || isCovered) return { mode };
    return wasEmpty
      ? { mode: 'legacy-normal', loss: { code: 'blend-without-backdrop', message: 'Nothing lies below this layer in its group, so its blend mode was set to Normal, which looks the same.', loses: 'editing' } }
      : { mode, loss: { code: 'blend-beyond-backdrop', message: 'Where nothing lies below this layer in its group, Photoshop shows it and this editor does not.', loses: 'look' } };
  }
}

export function isOpaque({ data }: Pixels): boolean {
  for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return false;
  return true;
}
