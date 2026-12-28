import type { QuadCorners } from '@/lib/homography';
import { RESTORE_FAULTS } from '@/lib/repairChoices';
import type { Point } from '@/model/types';

import type { Patch, Rect } from './patches';

export type RestoreFaultId = (typeof RESTORE_FAULTS)[number];

/** What the window calls a fault, and the layer that repairs it. */
export const RESTORE_NAMES: Readonly<Record<RestoreFaultId, string>> = {
  angle: 'Print at an angle',
  dust: 'Dust and specks',
  lines: 'Scratches and folds',
  faintLines: 'Faint lines',
  torn: 'Torn corner',
  stains: 'Stains',
  contrast: 'Low contrast',
  faded: 'Faded colors',
  yellowing: 'Yellowing',
  soft: 'Soft picture',
  toning: 'Warm tone',
};

export interface RestoreImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

type Extent = Pick<RestoreImage, 'width' | 'height'>;

/** Where a repair works, in shares of the page's width and height; a radius is a share of its width. */
export interface RestoreMarks {
  readonly spots: readonly { readonly x: number; readonly y: number; readonly radius: number }[];
  readonly lines: readonly (readonly Point[])[];
  readonly areas?: readonly (readonly Point[])[];
}

export interface RestoreFault {
  readonly id: RestoreFaultId;
  /** False when what was found may as well belong to the photo: the repair is offered, but starts switched off. */
  readonly isSure: boolean;
  readonly count?: number;
  /** Without marks a repair works on the whole page. */
  readonly marks?: RestoreMarks;
}

/** One area-masked channel lift for a stain. */
export interface StainLift {
  /** 255 where the full `gains` are needed. */
  readonly cover: Uint8Array;
  readonly gains: readonly [number, number, number];
}

/** A see-through stain: where it lies on the page, how strong it is there, and what brings the colors under it back. */
export interface Stain extends Rect, StainLift {
  readonly columns: number;
  readonly rows: number;
  /** Extra stacked passes (e.g. a ring's darker rim) so pale areas never clip against high peak gains. */
  readonly extra?: readonly StainLift[];
}

export interface YellowingParams {
  /** For a black and white print: its tint is taken out altogether. */
  readonly monochrome: boolean;
  readonly gains: readonly [number, number, number];
}

/** Lowest input, highest input and gamma of Levels, for each channel. */
export interface FadedColorParams {
  readonly red: readonly [number, number, number];
  readonly green: readonly [number, number, number];
  readonly blue: readonly [number, number, number];
}

export interface ContrastParams {
  readonly lowInput: number;
  readonly highInput: number;
  readonly gamma: number;
}

export interface SoftnessParams {
  /** Radius of Sharpen in pixels of the page, and its strength. */
  readonly radius: number;
  readonly strength: number;
}

/** What the window shows its picture from: the photo, and what each repair of pixels made of the page, small. */
export interface SmallPictures {
  readonly photo: RestoreImage;
  readonly angle: RestoreImage | null;
  /** Opaque where the repair changed the page. */
  readonly dust: RestoreImage | null;
  readonly lines: RestoreImage | null;
  readonly faintLines: RestoreImage | null;
  readonly torn: RestoreImage | null;
  readonly stainRims: RestoreImage | null;
}

/**
 * What one look at a photo found, with the repairs of its pixels already made at full size. The page is the photo itself
 * or, where the photo shows a print lying at an angle, that print laid straight. All places are pixels of the page.
 */
export interface OldPhoto {
  readonly photo: Extent;
  readonly page: Extent;
  /** The print's corners in the photo, from the top left clockwise, and the print laid straight. Null when the page is the photo. */
  readonly corners: QuadCorners | null;
  readonly straight: Uint8Array | null;
  readonly faults: readonly RestoreFault[];
  /** Whether something was seen that may be damage and may be the photo's own: then nobody can say that the photo needs no repair. */
  readonly isDoubtful: boolean;
  /** True when a fold crossed an eye or mouth and was left thinner and calmer so the Healing Brush can be offered. */
  readonly hasManualFoldHint?: boolean;
  readonly dust: readonly Patch[];
  readonly lines: readonly Patch[];
  /** Lines of a damaged print that may as well belong to the photo, mended over the others. */
  readonly faintLines: readonly Patch[];
  readonly torn: readonly Patch[];
  readonly stains: readonly Stain[];
  /** The line along the outline of a water stain, filled under the adjustment that lifts it. */
  readonly stainRims: readonly Patch[];
  readonly contrast: ContrastParams | null;
  readonly faded: FadedColorParams | null;
  readonly yellowing: YellowingParams | null;
  readonly soft: SoftnessParams | null;
  readonly small: SmallPictures;
}

export interface RestoreSettings {
  readonly on: Readonly<Record<RestoreFaultId, boolean>>;
  /** 0 to 1. */
  readonly strength: Readonly<Record<RestoreFaultId, number>>;
}

const forEach = <T>(value: (id: RestoreFaultId) => T): Record<RestoreFaultId, T> => Object.fromEntries(RESTORE_FAULTS.map((id) => [id, value(id)])) as Record<RestoreFaultId, T>;

/** Every sure repair on, at full strength, except a torn corner: what fills it is invented. */
export const usualSettings = (faults: readonly RestoreFault[]): RestoreSettings => ({
  on: forEach((id) => id !== 'torn' && faults.some((fault) => fault.id === id && fault.isSure)),
  strength: forEach(() => 1),
});

export const isRepaired = ({ on, strength }: RestoreSettings, id: RestoreFaultId): boolean => on[id] && strength[id] > 0;

/** False when a torn corner was named but had not enough nearby photo to fill it. */
export const hasRepairFor = (old: Pick<OldPhoto, 'torn'>, id: RestoreFaultId): boolean => id !== 'torn' || old.torn.length > 0;
