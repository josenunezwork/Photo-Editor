/**
 * Photoshop mixes layers in the picture's own values, this editor's everyday modes mix them in linear light. The Classic
 * family mixes as Photoshop does, so an imported layer takes its Classic mode where the two would look different: a soft
 * shadow in Normal would come out far too light. A solid, opaque layer keeps its everyday mode, which looks the same.
 */
import type { BlendMode as PsdBlendMode } from 'ag-psd';

import { APP_NAME } from '@/lib/brand';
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

/** What this app has called itself in the Photoshop files it saved. When it is renamed, its former name belongs here too. */
const OWN_NAMES: ReadonlySet<string> = new Set(['GIMPshop Web', APP_NAME]);

/**
 * Who wrote the file and for whom. Layers in our own modes look right only here, so a file of ours meant for ourselves opens
 * with them, as every one saved before 28 December 2026 does. A layer mixed as in Photoshop makes it a file meant for Photoshop.
 */
export const savedMixingNames = (layers: readonly Layer[]): { writerName: string; readerName: string } =>
  ({ writerName: APP_NAME, readerName: layers.some(({ blendMode }) => isPhotoshopMixing(blendMode)) ? 'Adobe Photoshop' : APP_NAME });
export const isSavedWithOwnMixing = (names: Readonly<{ writerName: string; readerName: string }> | undefined): boolean =>
  names !== undefined && OWN_NAMES.has(names.writerName) && names.readerName === names.writerName;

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

/** One bit for each pixel. */
interface Coverage { readonly painted: Uint8Array; readonly opaque: Uint8Array }

/** Kept, because every group around a layer asks again, and each reading of `data` can unpack the layer from the file. */
const coverages = new WeakMap<Pixels, Coverage>();

function coverageOf(pixels: Pixels): Coverage {
  const known = coverages.get(pixels);
  if (known) return known;
  const { data } = pixels, count = pixels.width * pixels.height;
  const painted = new Uint8Array(Math.ceil(count / 8)), opaque = new Uint8Array(painted.length);
  for (let at = 0; at < count; at += 1) {
    const alpha = data[at * 4 + 3]!;
    if (alpha > 0) painted[at >> 3]! |= 1 << (at & 7);
    if (alpha === 255) opaque[at >> 3]! |= 1 << (at & 7);
  }
  const coverage = { painted, opaque };
  coverages.set(pixels, coverage);
  return coverage;
}

/** Pixels where they lie in the picture. */
export interface PlacedPixels { readonly x: number; readonly y: number; readonly pixels: Pixels }

export const placedPixels = ({ offset }: Layer, pixels: Pixels): PlacedPixels => ({ x: Math.round(offset.x), y: Math.round(offset.y), pixels });

/** The pixels of the picture under fully opaque ones of any layer added, so that no layer has to stay in memory for it. */
class SolidGround {
  private readonly bits: Uint8Array;

  constructor(private readonly picture: Readonly<{ width: number; height: number }>) {
    this.bits = new Uint8Array(Math.ceil(picture.width * picture.height / 8));
  }

  add(part: PlacedPixels): void {
    this.everyPixel(part, 'opaque', (at) => {
      this.bits[at >> 3]! |= 1 << (at & 7);
      return true;
    });
  }

  /** Whether every painted pixel of `part` inside the picture lies on it. */
  carries(part: PlacedPixels): boolean {
    return this.everyPixel(part, 'painted', (at) => (this.bits[at >> 3]! & (1 << (at & 7))) !== 0);
  }

  /** Whether `test` holds for the place in the picture of each pixel of `part` that counts. */
  private everyPixel({ pixels, x, y }: PlacedPixels, counts: keyof Coverage, test: (at: number) => boolean): boolean {
    const { height, width } = pixels, bits = coverageOf(pixels)[counts];
    const left = Math.max(0, x), right = Math.min(this.picture.width, x + width);
    for (let row = Math.max(0, y); row < Math.min(this.picture.height, y + height); row += 1) {
      const start = (row - y) * width - x, toPicture = row * this.picture.width - start;
      for (let at = start + left; at < start + right; at += 1) {
        const byte = bits[at >> 3]!;
        if (byte === 0) at |= 7;
        else if ((byte & (1 << (at & 7))) !== 0 && !test(at + toPicture)) return false;
      }
    }
    return true;
  }
}

/**
 * Follows what lies below, in one group that is drawn on its own or in the whole picture. In Photoshop a layer without
 * anything below it is painted plainly; here a mode that needs something below would make it vanish.
 */
export class PhotoshopBackdrop {
  private isEmpty = true;
  /** Not on the ground yet: most files never ask. */
  private readonly below: PlacedPixels[] = [];
  private ground: SolidGround | null = null;

  constructor(private readonly picture: Readonly<{ width: number; height: number }>) {}

  /** Call it from the bottom up. `parts` is what the layer, or the group, is made of; `solid` those of them that hide what is below when painted plainly. */
  add({ blendMode: mode, clipToBelow, visible }: Layer, parts: readonly PlacedPixels[], solid: readonly PlacedPixels[]): { readonly mode: BlendMode; readonly loss?: MixingLoss } {
    if (!visible || clipToBelow || parts.length === 0) return { mode };
    const wasEmpty = this.isEmpty;
    const isFine = NEEDS_NOTHING_BELOW.has(mode) || (!wasEmpty && this.carries(parts));
    this.isEmpty = false;
    if (wasEmpty || NEEDS_NOTHING_BELOW.has(mode)) this.below.push(...solid);
    if (isFine) return { mode };
    return wasEmpty
      ? { mode: 'legacy-normal', loss: { code: 'blend-without-backdrop', message: 'Nothing lies below this layer in its group, so its blend mode was set to Normal, which looks the same.', loses: 'editing' } }
      : { mode, loss: { code: 'blend-beyond-backdrop', message: 'Where nothing lies below this layer in its group, Photoshop shows it and this editor does not.', loses: 'look' } };
  }

  private carries(parts: readonly PlacedPixels[]): boolean {
    const ground = this.ground ??= new SolidGround(this.picture);
    for (const part of this.below.splice(0)) ground.add(part);
    return parts.every((part) => ground.carries(part));
  }
}

/** Painted plainly, nothing below shows through where such a layer is opaque. */
export const hidesBelow = ({ blendIf, clipToBelow, hasMask, opacity }: Layer): boolean => opacity >= 1 && !hasMask && !clipToBelow && !blendIf;
export const isPaintedPlainly = ({ blendMode }: Layer): boolean => NEEDS_NOTHING_BELOW.has(blendMode);
