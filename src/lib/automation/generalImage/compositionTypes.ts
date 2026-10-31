/** Closed native recipes let the canvas stage editable layers without agent command authority. */
export type GeneralImageCompositionPlan =
  | Readonly<{ kind: 'masked-adjustment'; regionId: string; adjustment: 'hue-saturation' | 'brightness-contrast' | 'gaussian-blur'; values: Readonly<Record<string, number>>; name: string }>
  | Readonly<{ kind: 'source-cutout'; regionId: string; name: string }>
  | Readonly<{ kind: 'text-behind-subject'; regionId: string; text: string; color: string; fontSize: number; x: number; y: number; name: string }>
  | Readonly<{ kind: 'layer-transform'; regionId: string; x: number; y: number; scale: number; rotation: number; name: string }>;

export interface GeneralImageStagedComposition {
  readonly stagedId: string;
  readonly pixels: Readonly<{ width: number; height: number; rgbaBase64: string }>;
  readonly plan: GeneralImageCompositionPlan;
}
