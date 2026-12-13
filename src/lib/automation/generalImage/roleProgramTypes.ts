import type { BrandMarkFinding } from '@/lib/marketplace/brandMarks';
import type { CataloguePlacedMarkMeasurement } from './catalogueSetSummary';
import type { BrandMarkPlacementKind } from './logoPlacement';
import type {
  AdjustmentNodeValue,
  DeriveChecksFn,
  DetailTransferMode,
  Doubt,
  LayerProgram,
  NextRepairFn,
  PartAtlas,
  PartId,
  RankCropsFn,
  Raster,
  ReframeSpec,
  RenderProgramFn,
  ResolveMatteFn,
  ReviewDraftFn,
  Rgb,
  RunSourceFn,
  Source,
  Verdict,
} from './layerProgramTypes';
import type { GeneralImageMethodLogoCorner } from './methodRecipeTypes';
import type { GeneralImageMethodParameter, GeneralImageMethodScalar } from './methodTypes';

export const ROLE_PROGRAM_SCHEMA = 'layer-program-role-template-v1' as const;

export const ROLE_PROGRAM_LIMITS = /*#__PURE__*/ Object.freeze({
  maxNameLength: 80,
  maxDescriptionLength: 500,
  maxIdLength: 80,
  maxParameters: 8,
  maxPreLayers: 12,
  maxPostLayers: 8,
  maxQueries: 16,
  maxMatteDepth: 8,
  maxMatteTerms: 16,
  maxDimension: 16_384,
  minMargin: 0,
  maxMargin: 0.45,
  minEnlargement: 1,
  maxEnlargement: 4,
  maxToneEv: 1.0,
  maxJsonBytes: 200_000,
});

/** Closed symbolic part roles bound at compile time against each photo's PartAtlas. */
export const ROLE_NAMES = /*#__PURE__*/ Object.freeze([
  'subject',
  'backdrop',
  'cast-shadow',
  'contact-shadow',
  'interior-holes',
  'hardware',
  'corner-marks',
  'margin-text',
  'floor',
  'wall',
  'glass-pane',
  'person',
  'learned-brand-marks',
  'brand-mark-slot',
  'full-frame',
  'capability-mask',
] as const);

export type RoleName = (typeof ROLE_NAMES)[number];

/** Role-bound Tier-1 grounding query stored in a reusable RoleProgram (never holds single-photo pixel boxes). */
export type RoleQuery =
  | Readonly<{ kind: 'find'; noun: string; count: 'one' | 'all'; within?: RoleRef }>
  | Readonly<{ kind: 'auto-people' }>
  | Readonly<{ kind: 'auto-hardware' | 'interior-holes'; inside: RoleRef }>
  | Readonly<{ kind: 'capability-mask'; capabilityId: string }>;

export interface NamedRoleQuery {
  readonly id: PartId;
  readonly query: RoleQuery;
}

/** Execution environment tier: browser-only degrades worker-backed sources rather than refusing. */
export type RoleProgramRuntimeTier = 'browser-only' | 'paired-worker';

/** Symbolic role reference resolved against a photo's PartAtlas during zero-token compilation. */
export type RoleRef =
  | Readonly<{ role: Exclude<RoleName, 'capability-mask'>; selection?: 'one' | 'all' }>
  | Readonly<{ role: 'capability-mask'; capabilityId: string }>
  | Readonly<{ part: PartId }>;

/** Set algebra over symbolic roles; compiles directly to `MatteExpr`. */
export type RoleMatteExpr =
  | RoleRef
  | Readonly<{ union: readonly RoleMatteExpr[] }>
  | Readonly<{ intersect: readonly RoleMatteExpr[] }>
  | Readonly<{ minus: readonly [RoleMatteExpr, RoleMatteExpr] }>
  | Readonly<{ ring: RoleMatteExpr; px: number }>
  | Readonly<{ holesOf: RoleMatteExpr }>
  | Readonly<{ not: RoleMatteExpr }>
  /**
   * A fixed place, as fractions of the canvas (no `of`) or of a role's grounded box, each in [-0.5, 1.5].
   * Compiles to a hard `{ rect }` clamped to the canvas. Layer `where`/`protect` only, never a frame subject.
   */
  | Readonly<{ box: RoleBox; of?: RoleRef }>;

/** Box of a `RoleMatteExpr` box leaf; `x0 < x1`, `y0 < y1`. */
export type RoleBox = Readonly<{ x0: number; y0: number; x1: number; y1: number }>;

/** Optional dynamic binding to set-summary or scene-relative tone targets for an adjustment layer. */
export interface RoleToneSyncBinding {
  readonly mode: 'set-median' | 'reference';
  readonly maxExposureEv: number;
  readonly matchWhiteBalance: boolean;
  readonly referenceLuminance?: number;
  readonly referenceLinearRgb?: readonly [number, number, number] | null;
  /** Direction of the qualitative request so a scene-normalised adjustment never contradicts intent. */
  readonly direction?: 'brighten' | 'darken' | 'neutral';
}

/** Colour binding stored in a reusable patch layer: either explicitly named by the person or resolved from the photo's scene role. */
export type RoleColorTarget =
  | Readonly<{ kind: 'explicit'; rgb: Rgb }>
  | Readonly<{ kind: 'scene-role'; role: 'backdrop' | 'surround' }>;

/** Single layer inside a reusable role-bound program template. */
export type RoleLayer =
  | Readonly<{
      id: string;
      kind: 'adjust';
      intent: string;
      where: RoleMatteExpr;
      protect?: RoleMatteExpr;
      node: AdjustmentNodeValue;
      toneSync?: RoleToneSyncBinding;
      optional?: boolean;
    }>
  | Readonly<{
      id: string;
      kind: 'patch';
      intent: string;
      where: RoleMatteExpr;
      protect?: RoleMatteExpr;
      over?: string;
      source: Source;
      detail: DetailTransferMode;
      colorTarget?: RoleColorTarget;
      /** Optional browser-only fallback when `source` prefers a paired local worker. */
      browserFallback?: Source;
      optional?: boolean;
    }>;

/** Reframe policy inside a role-bound program template. */
export type RoleReframeSpec =
  | Readonly<{
      kind: 'frame';
      width: number;
      height: number;
      square: boolean;
      margin: number | null;
      marginPixels: number | null;
      subject?: RoleMatteExpr;
      padding: Rgb | 'transparent' | 'auto';
      maxEnlargement?: number;
      whenTooSmall?: 'needs-check' | 'keep-size';
      keepSizeMinFill?: number;
    }>
  | Readonly<{
      kind: 'straighten';
      width: number;
      height: number;
      rotationDegrees: number | null;
    }>
  | Readonly<{
      kind: 'upscale';
      scale: number;
      width: number;
      height: number;
    }>;

/** Optional corner logo replacement asset metadata carried by a role program. */
export interface RoleProgramReplacementAsset {
  readonly assetId: string;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly corner: GeneralImageMethodLogoCorner;
  readonly size: number;
  readonly insetX: number;
  readonly insetY: number;
  readonly pngBase64?: string;
  readonly placement?: BrandMarkPlacementKind;
}

export interface RoleProgramPolicies {
  /** Person protection stays fail-closed across every tier and compilation path. */
  readonly personProtection: 'fail-closed';
  /** Browser-only mode degrades worker-preferred sources rather than refusing the run. */
  readonly browserFallback: 'degrade';
  readonly shadow?: 'keep' | 'remove' | 'add';
  readonly logos?: 'keep' | 'remove' | 'replace';
  readonly toneSync?: 'preserve' | 'set-median' | 'reference';
  readonly maxEnlargement?: number;
  readonly whenTooSmall?: 'needs-check' | 'keep-size';
  readonly keepSizeMinFill?: number;
}

/**
 * Reusable role-bound edit program compiled per photo at 0 LLM tokens.
 * Runs identically across Ask, saved looks, CLI catalogues, and the automation command surface.
 */
export interface RoleProgram {
  readonly schema: typeof ROLE_PROGRAM_SCHEMA;
  readonly templateId: string;
  readonly name: string;
  readonly description: string;
  readonly execution: 'device-local';
  readonly parameters: readonly GeneralImageMethodParameter[];
  readonly queries?: readonly NamedRoleQuery[];
  readonly pre: readonly RoleLayer[];
  readonly reframe: RoleReframeSpec | null;
  readonly post: readonly RoleLayer[];
  readonly policies: RoleProgramPolicies;
  readonly replacementAsset?: RoleProgramReplacementAsset;
  readonly sourceMethodDigest?: string;
}

export const PROGRAM_MEMORY_SCHEMA = 'program-memory-v1' as const;

export type ProgramSubjectClass =
  | 'isolated-product'
  | 'transparent-cutout'
  | 'scene-with-planes'
  | 'multi-part-scene'
  | 'full-frame';

/** Photo-independent scene signature used for program memory retrieval (never contains digests or pixel coordinates). */
export interface ProgramSceneSignature {
  readonly backdrop: 'plain' | 'transparent' | 'scene' | 'uncertain';
  readonly subjectClass: ProgramSubjectClass;
  readonly partRoles: readonly RoleName[];
  readonly hasReferenceAsset: boolean;
}

export const PROGRAM_GOAL_ACTIONS = /*#__PURE__*/ Object.freeze([
  'remove-corner-marks',
  'remove-margin-text',
  'remove-mark',
  'replace-backdrop',
  'cutout-backdrop',
  'recolor',
  'adjust-tone',
  'frame',
  'straighten',
  'upscale',
  'replace-logo',
  'ground-composite',
  'inpaint',
] as const);

export type ProgramGoalAction = (typeof PROGRAM_GOAL_ACTIONS)[number];

/** Normalized structural intent shape extracted from a request or RoleProgram. */
export interface ProgramGoalShape {
  readonly actions: readonly ProgramGoalAction[];
  readonly targetRoles: readonly RoleName[];
  readonly reframeKind: 'frame' | 'straighten' | 'upscale' | null;
  readonly frameSize: Readonly<{ width: number; height: number; square: boolean }> | null;
  readonly frameMargin: number | null;
  readonly targetRgb: Rgb | null;
  readonly toneDirection: 'brighten' | 'darken' | 'warm' | 'cool' | 'contrast' | 'vivid' | 'muted' | 'neutral' | null;
  readonly keywords: readonly string[];
}

export type ProgramMemorySourceKind = 'kept-program' | 'catalogue-method';

export interface ProgramMemoryEntry {
  readonly entryId: string;
  readonly templateDigest: string;
  readonly sourceKind: ProgramMemorySourceKind;
  readonly methodId?: string;
  readonly roleProgram: RoleProgram;
  readonly sceneSignature: ProgramSceneSignature;
  readonly goalShape: ProgramGoalShape;
  /** Salted hashes of distinct photos where this entry earned a clean Keep (never raw sourceSha256). */
  readonly qualifiedPhotoHashes?: readonly string[];
  readonly replayChecks?: readonly string[];
  readonly photoOrientation?: 'portrait' | 'square' | 'landscape';
  readonly photoAspectRatio?: number;
  readonly keepCount: number;
  readonly successCount: number;
  readonly failureCount: number;
  readonly consecutiveFailures: number;
  readonly retired: boolean;
  readonly createdAt: number;
  readonly lastUsedAt: number;
  readonly lastFailureReason?: string;
}

export interface ProgramMemorySnapshot {
  readonly schema: typeof PROGRAM_MEMORY_SCHEMA;
  readonly entries: readonly ProgramMemoryEntry[];
}

export type ProgramMemoryMatchKind = 'exact' | 'near';

export interface RetrievedProgramMatch {
  readonly entry: ProgramMemoryEntry;
  readonly matchKind: ProgramMemoryMatchKind;
  readonly score: number;
  readonly matchedRoles: readonly RoleName[];
  readonly compiled: RoleProgramCompileResult;
  readonly referenceOnly?: true;
}

export interface ProgramMemoryRetrievalResult {
  readonly exactMatch: RetrievedProgramMatch | null;
  readonly nearMatches: readonly RetrievedProgramMatch[];
}

/** Recorded graceful degradation when a browser-only tier runs a worker-preferred source. */
export interface RoleProgramDegradation {
  readonly layerId: string;
  readonly requestedSourceKind: string;
  readonly fallbackSourceKind: string;
  readonly note: string;
}

export interface RoleProgramCompileResult {
  readonly program: LayerProgram;
  readonly boundRoles: Readonly<Record<string, PartId>>;
  readonly skippedOptionalLayerIds: readonly string[];
  readonly missingRequiredRoles: readonly RoleName[];
  readonly ambiguousRoles?: readonly RoleName[];
  readonly incompatibleParameters?: readonly string[];
  /** Fixed places (boxes) that could not be placed exactly: each holds the photo. */
  readonly boxHolds?: readonly string[];
  readonly degradations: readonly RoleProgramDegradation[];
  readonly tokensUsed: 0;
  readonly providerCalls: 0;
}

/** Per-photo pre- and post-render measurements collected during a catalogue run. */
export interface CataloguePhotoMeasurement {
  readonly photoId: string;
  readonly sourceSha256: string;
  readonly width: number;
  readonly height: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly subjectFound: boolean;
  readonly subjectReliable: boolean;
  readonly touchesBorder: boolean;
  readonly personDetected: boolean;
  readonly fill: number | null;
  readonly center: readonly [number, number] | null;
  readonly margins: readonly [number, number, number, number] | null;
  readonly backgroundRgb: readonly [number, number, number];
  readonly backgroundResidualRms: number;
  readonly exposureLog2: number | null;
  readonly whiteBalanceLog2: readonly [number, number] | null;
  readonly enlargementScale: number | null;
  readonly outsideMatteMaxDelta: number;
  readonly cornerMarkResidual: number;
  readonly cornerMarksDetected: number;
}

export interface RobustSpread {
  readonly count: number;
  readonly median: number;
  readonly mad: number;
}

/** Set-wide measurements computed deterministically over the catalogue run's own outputs. */
export interface CatalogueSetSummary {
  readonly schema: 'catalogue-set-summary-v1';
  readonly templateDigest: string;
  readonly count: number;
  readonly cleanCount: number;
  readonly lookCount: number;
  readonly partialCount: number;
  readonly outlierCount: number;
  readonly tokensUsed: 0;
  readonly providerCalls: 0;
  readonly spendMicros: 0;
  readonly fill: RobustSpread | null;
  readonly centerX: RobustSpread | null;
  readonly centerY: RobustSpread | null;
  readonly backgroundResidualRms: RobustSpread | null;
  readonly exposureLog2: RobustSpread | null;
  readonly whiteBalanceRedLog2: RobustSpread | null;
  readonly whiteBalanceBlueLog2: RobustSpread | null;
  readonly enlargementScale: RobustSpread | null;
  readonly learnedBrandMarkTemplates: number;
  readonly targetReframe: Pick<Extract<ReframeSpec, { kind: 'frame' }>, 'width' | 'height' | 'margin'> | null;
}

export type CatalogueOutlierReason =
  | 'person-detected'
  | 'subject-missing'
  | 'subject-unreliable'
  | 'output-size-mismatch'
  | 'outside-matte-delta'
  | 'enlargement-exceeded'
  | 'fill-outlier'
  | 'centering-outlier'
  | 'background-residual-outlier'
  | 'exposure-outlier'
  | 'white-balance-outlier'
  | 'corner-mark-residual'
  | 'gating-doubt';

export interface CatalogueOutlier {
  readonly photoId: string;
  readonly sourceSha256: string;
  readonly severity: 'escalate' | 'review';
  readonly reasons: readonly CatalogueOutlierReason[];
  readonly metricValue: number | null;
  readonly doubts: readonly Doubt[];
  readonly note: string;
}

/**
 * Runtime ports matching the frozen `layerProgramTypes.ts` function contracts.
 * Allows parallel development against thin doubles and drop-in replacement by L1/L2/L3 modules.
 */
export interface LayerProgramCataloguePorts {
  readonly tier: RoleProgramRuntimeTier;
  readonly buildAtlas: (source: Raster, sourceSha256: string, options?: {
    readonly learnedMarkMask?: Uint8Array | null;
    readonly learnedBrandMark?: BrandMarkFinding | null;
    readonly subjectMask?: Uint8Array | null;
    readonly strictSubject?: boolean;
    readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
    readonly personMask?: Uint8Array | null;
    readonly replacementAsset?: RoleProgramReplacementAsset;
    readonly workingEdge?: number;
  }) => PartAtlas | Promise<PartAtlas>;
  readonly resolveMatte: ResolveMatteFn;
  readonly runSource: RunSourceFn;
  readonly render: (...args: [...Parameters<RenderProgramFn>,
    onMarkPlacement?: (placement: CataloguePlacedMarkMeasurement) => void]) => ReturnType<RenderProgramFn>;
  readonly deriveChecks: DeriveChecksFn;
  readonly rankCrops?: RankCropsFn;
  readonly review?: ReviewDraftFn;
  readonly nextRepair?: NextRepairFn;
}

export type RoleProgramParameters = Readonly<Record<string, GeneralImageMethodScalar>>;

export interface CataloguePhotoRunResult {
  readonly photoId: string;
  readonly sourceSha256: string;
  readonly outputSha256: string;
  readonly program: LayerProgram;
  readonly raster: Raster;
  readonly verdict: Verdict;
  readonly measurement: CataloguePhotoMeasurement;
  readonly degradations: readonly RoleProgramDegradation[];
  readonly outlier: CatalogueOutlier | null;
  readonly tokensUsed: 0;
  readonly providerCalls: 0;
}
