/** Task-local segmentation resources remain outside immutable task assets and model text. */
export const GENERAL_IMAGE_REGION_LIMITS = Object.freeze({ maxRegions: 12, maxRegionOperations: 8, maxRefinementsPerRegion: 2, maxAlphaBytes: 50 * 1024 * 1024, maxOverlayPreviews: 4 });

export type GeneralImageRegionPrompt = Readonly<{
  kind: 'geometric';
  foreground: readonly (readonly [number, number])[];
  background: readonly (readonly [number, number])[];
  box: readonly [readonly [number, number], readonly [number, number]] | null;
}> | Readonly<{ kind: 'text'; text: string; exemplarBox: readonly [readonly [number, number], readonly [number, number]] | null }>;

export type GeneralImageRegionDerivation = 'union' | 'intersect' | 'subtract' | 'invert' | 'dilate' | 'erode';
export type GeneralImageRegionOperation =
  | Readonly<{ kind: 'segment'; sourceAssetId: string; modelId: string; prompt: GeneralImageRegionPrompt }>
  | Readonly<{ kind: 'refine'; regionId: string; prompt: Extract<GeneralImageRegionPrompt, { kind: 'geometric' }> }>
  | Readonly<{ kind: 'derive'; operation: GeneralImageRegionDerivation; regionIds: readonly string[]; radiusPx?: number }>;

export interface GeneralImageRegionCapability {
  readonly modelId: string;
  readonly checkpointSha256: string;
  readonly promptKinds: readonly GeneralImageRegionPrompt['kind'][];
  readonly scoreKind: 'predicted-iou' | 'detector-confidence';
}

export interface GeneralImageRegionBounds { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface GeneralImageRegionReference {
  readonly id: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceAssetId: string;
  readonly sourceSha256: string;
  readonly maskSha256: string;
  readonly width: number;
  readonly height: number;
  readonly modelId: string;
  readonly checkpointSha256: string;
  readonly version: number;
  readonly bounds: GeneralImageRegionBounds;
  readonly coverage: number;
  readonly score: number | null;
  readonly scoreKind: GeneralImageRegionCapability['scoreKind'] | null;
  readonly parentIds: readonly string[];
  /** Preview bytes travel only through the existing share-gated preview list. */
  readonly overlayPreviewId: string | null;
}

/** The alpha payload is only legal on the paired-worker/browser resource path. */
export interface GeneralImageRegionResource extends GeneralImageRegionReference { readonly alpha8Base64: string }
export interface GeneralImageRegionRequest<Asset> { readonly version: 'general-image-v4'; readonly taskId: string; readonly intentEpoch: number; readonly assets: readonly Asset[]; readonly operation: GeneralImageRegionOperation }
/** Every returned alpha payload is already intersected with the original permitted area. */
export interface GeneralImageRegionResult { readonly regions: readonly GeneralImageRegionResource[] }
