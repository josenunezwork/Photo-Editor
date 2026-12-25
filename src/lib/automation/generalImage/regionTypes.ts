import type { GeneralImageCurrentRegionInput } from './currentRegionInputTypes';

/** Task-local segmentation resources remain outside immutable task assets and model text. */
export const GENERAL_IMAGE_REGION_LIMITS = /*#__PURE__*/ Object.freeze({ maxRegions: 12, maxRegionOperations: 8, maxRefinementsPerRegion: 2, maxAlphaBytes: 50 * 1024 * 1024, maxOverlayPreviews: 4 });

export type GeneralImageRegionPrompt = Readonly<{
  kind: 'geometric';
  foreground: readonly (readonly [number, number])[];
  background: readonly (readonly [number, number])[];
  box: readonly [readonly [number, number], readonly [number, number]] | null;
  /**
   * The object's name, only with a box on a segment request: data for SAM's text prompt, never an operation. The worker
   * also asks by this name and compares (`scripts/generalImageWorker/samRegionCheck.ts`).
   */
  label?: string;
}> | Readonly<{ kind: 'text'; text: string; exemplarBox: readonly [readonly [number, number], readonly [number, number]] | null }>;

export type GeneralImageRegionDerivation = 'union' | 'intersect' | 'subtract' | 'invert' | 'dilate' | 'erode';
export type GeneralImageRegionOperation =
  | Readonly<{ kind: 'segment'; sourceAssetId: string; modelId: string; prompt: GeneralImageRegionPrompt }>
  | Readonly<{ kind: 'refine'; regionId: string; prompt: Extract<GeneralImageRegionPrompt, { kind: 'geometric' }> }>
  | Readonly<{ kind: 'derive'; operation: GeneralImageRegionDerivation; regionIds: readonly string[]; radiusPx?: number }>;

export interface GeneralImageRegionCapability {
  readonly modelId: string;
  readonly checkpointSha256: string;
  /** A model can attach a different score semantic to each supported prompt mode. */
  readonly scoreModes: readonly Readonly<{ promptKind: GeneralImageRegionPrompt['kind']; scoreKind: 'predicted-iou' | 'detector-confidence' }>[];
}

export interface GeneralImageRegionBounds { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
interface GeneralImageRegionReferenceBase {
  readonly id: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceAssetId: string;
  /** Digest of the actual segmentation input; immutable ORIGINAL protection remains separate. */
  readonly sourceSha256: string;
  readonly maskSha256: string;
  readonly width: number;
  readonly height: number;
  readonly version: number;
  readonly bounds: GeneralImageRegionBounds;
  readonly coverage: number;
  readonly parentIds: readonly string[];
  /** Preview bytes travel only through the existing share-gated preview list. */
  readonly overlayPreviewId: string | null;
  /** Present only when true: deterministic overlay-text mask already grown by its measured halo/shadow radius; planner dilation is refused. */
  readonly alreadyGrown?: true;
}
/**
 * A model region that is the union of several text detections. `name-cross-check`: a labelled box whose box mask disagreed
 * with the name's detections inside the box (IoU below 0.85) and was replaced by them. `all-instances`: every detection of a
 * text prompt, returned beside the first instances when there were more than fit one answer. `instances` counts the
 * detections united; the region's score is the lowest of their detector confidences.
 */
export interface GeneralImageRegionDetectionUnion {
  readonly basis: 'name-cross-check' | 'all-instances';
  readonly instances: number;
  /** Number of kept cells directly detected by the segmentation model. */
  readonly detectedCount?: number;
  /** Number of lattice cells inferred from verified image edge + interior evidence. */
  readonly inferredCount?: number;
  /** Bounding boxes of inferred cells so overlays draw them distinctly from detected ones. */
  readonly inferredRects?: readonly GeneralImageRegionBounds[];
}
export type GeneralImageRegionReference =
  | Readonly<GeneralImageRegionReferenceBase & {
    readonly provenance: 'model'; readonly modelId: string; readonly checkpointSha256: string; readonly score: number; readonly scoreKind: 'predicted-iou' | 'detector-confidence';
    /** Present only when true: the cleaned mask's boundary length per square root of area exceeds 30. Do not build on it. */
    readonly unreliable?: true;
    readonly detectionUnion?: GeneralImageRegionDetectionUnion;
  }>
  | Readonly<GeneralImageRegionReferenceBase & { readonly provenance: 'derived'; readonly modelId: 'derived'; readonly checkpointSha256: null; readonly score: null; readonly scoreKind: null }>;

/** The raw source-bound alpha payload is legal only on the paired-worker/browser path. */
export type GeneralImageRegionResource = GeneralImageRegionReference & Readonly<{ alpha8Base64: string }>;
export interface GeneralImageRegionRequest<Asset> { readonly currentRegionInput?: GeneralImageCurrentRegionInput; readonly version: 'general-image-v13'; readonly taskId: string; readonly intentEpoch: number; readonly assets: readonly Asset[]; readonly operation: GeneralImageRegionOperation }
/** Returned masks describe source regions. Dispatch computes effective edit support separately. */
export interface GeneralImageRegionOutcome {
  readonly kind: 'alternatives' | 'instances' | 'derived';
  readonly matchedCount: number;
  readonly returnedCount: number;
  readonly hasMore: boolean;
}
/** `evictedRegionIds` names least-recently-used handles the worker retired so this result could fit its task limits. */
export interface GeneralImageRegionResult { readonly regions: readonly GeneralImageRegionResource[]; readonly outcome: GeneralImageRegionOutcome; readonly evictedRegionIds?: readonly string[] }
/** Recoverable `region-unavailable` refusals; the planner receives them as feedback instead of a task failure. */
export const GENERAL_IMAGE_REGION_REFUSAL_REASONS = /*#__PURE__*/ Object.freeze(['capacity', 'unknown-region', 'empty-region', 'already-grown'] as const);
export type GeneralImageRegionRefusalReason = typeof GENERAL_IMAGE_REGION_REFUSAL_REASONS[number];
