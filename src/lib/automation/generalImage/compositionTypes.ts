import type { GeneralImageWholePhotoFlag } from './editScope';

/** Closed native recipes let the canvas stage editable layers without agent command authority. */
export type GeneralImageCompositionPlan =
  | Readonly<{ kind: 'masked-adjustment'; regionId: string; adjustment: 'brightness-contrast'; values: Readonly<{ brightness: number; contrast: number }>; name: string }>
  | Readonly<{ kind: 'masked-adjustment'; regionId: string; adjustment: 'gaussian-blur'; values: Readonly<{ stdDevX: number; stdDevY: number }>; name: string }>
  | Readonly<{ kind: 'masked-adjustment'; regionId: string; adjustment: 'hue-saturation'; values: Readonly<{ hue: readonly number[]; saturation: readonly number[]; lightness: readonly number[]; overlap: number }>; name: string }>
  | Readonly<{ kind: 'masked-adjustment'; regionId: string; adjustment: 'color-balance'; values: Readonly<{ cyanRed: readonly [number, number, number]; magentaGreen: readonly [number, number, number]; yellowBlue: readonly [number, number, number]; preserveLuminosity: true }>; name: string }>
  | Readonly<{ kind: 'source-cutout'; regionId: string; name: string }>
  | Readonly<{ kind: 'text-behind-subject'; regionId: string; text: string; color: string; fontSize: number; x: number; y: number; name: string }>
  | Readonly<{ kind: 'layer-transform'; regionId: string; x: number; y: number; scale: number; rotation: number; name: string }>;

export interface GeneralImageStagedComposition {
  readonly stagedId: string;
  readonly pixels: Readonly<{ width: number; height: number; rgbaBase64: string }>;
  readonly plan: GeneralImageCompositionPlan;
  readonly canonicalRegionKey?: string | null;
  readonly wholePhotoScope?: GeneralImageWholePhotoFlag | null;
}

export interface GeneralImageCompositionRefusal {
  readonly kind: 'refused';
  readonly reason: 'text-not-visible';
  readonly textVisibility: Readonly<{ glyphAlphaSum: number; visibleAlphaSum: number; visibleFraction: number }>;
}
