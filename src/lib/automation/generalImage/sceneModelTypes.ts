import type { NativeMarkRead } from './nativeMarkGrounding';
import type { MatteWriteScope } from './layerProgramTypes';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { GroundedMarkTarget, PartAtlas, PartGridCell, PartGridIndex, PartId, PartQuery, PartRef } from './layerProgramTypes';
import type { LocalPhotoFrameFacts } from './localFrameRunner';
import type { GeneralImageCornerRepair } from './operationRaster';
import type { GeneralImageOperationScene, OperationCorner } from './operationRegistry';
import type { GeneralImageOperationFacts } from './operationSceneFacts';
import type { GeneralImagePixels, GeneralImagePreview } from './types';

/** Stable schema version for serialized compact SceneModel descriptions. */
export const SCENE_MODEL_VERSION = 'scene-model-v1' as const;

/** Normalized coordinate grid shared with mark removal, local skills, and part bounds. */
export const SCENE_MODEL_GRID = 10_000;

/** Resource bounds prevent upfront native-mask bloat while preserving cached Tier-1 parts across turns. */
export const SCENE_MODEL_LIMITS = /*#__PURE__*/ Object.freeze({
  maxParts: 48,
  maxMaskBytes: 50 * 1024 * 1024,
  maxRelations: 96,
  maxDescriptionParts: 24,
  maxDescriptionRelations: 32,
  maxPartCropEdge: 512,
  maxCacheEntries: 8,
  minSamScore: 0.8,
  minSamPersonProtectionScore: 0.65,
});

export const SCENE_PART_KINDS = /*#__PURE__*/ Object.freeze([
  'product',
  'product-subpart',
  'backdrop',
  'cast-shadow',
  'contact-shadow',
  'interior-hole',
  'hardware',
  'text',
  'mark',
  'label',
  'logo',
  'glass-pane',
  'person',
  'floor',
  'wall',
  'occluder',
  'custom',
] as const);

export type ScenePartKind = typeof SCENE_PART_KINDS[number];
export type ScenePartName = string;

export const SCENE_SURFACE_KINDS = /*#__PURE__*/ Object.freeze([
  'flat',
  'textured',
  'periodic',
  'reflective',
  'transparent',
  'mixed',
] as const);

export type SceneSurfaceKind = typeof SCENE_SURFACE_KINDS[number];

export const SCENE_RELATION_KINDS = /*#__PURE__*/ Object.freeze([
  'attached-to',
  'occludes',
  'rests-on',
  'contains',
  'overlaps',
  'adjacent-to',
] as const);

export type SceneRelationKind = typeof SCENE_RELATION_KINDS[number];

export interface ScenePixelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SceneNormalizedBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** One `[x, y]` click on the shared `0..SCENE_MODEL_GRID` normalized grid. */
export type SceneNormalizedPoint = readonly [number, number];

/** Most clicks one interactive prompt may carry (foreground plus background); equals SAM 3.1's own prompt cap. */
export const SCENE_POINT_PROMPT_MAX_POINTS = 16;

/**
 * Interactive SAM prompt: clicks inside the wanted object (`foreground`), clicks on neighbours to keep out
 * (`background`), and an optional seed box. At least one foreground click or a box is required.
 */
export interface ScenePointPrompt {
  readonly foreground: readonly SceneNormalizedPoint[];
  readonly background: readonly SceneNormalizedPoint[];
  readonly box?: SceneNormalizedBox;
}

export interface ScenePartBounds {
  readonly native: ScenePixelBox;
  readonly working: ScenePixelBox;
  readonly normalized: SceneNormalizedBox;
}

export interface ScenePeriodicityDescriptor {
  readonly score: number;
  readonly axis: 'horizontal' | 'vertical' | 'grid' | 'none';
  readonly periodPx: number | null;
  readonly isPeriodic: boolean;
}

export interface SceneReflectivityDescriptor {
  readonly score: number;
  readonly specularFraction: number;
  readonly isReflective: boolean;
}

export interface SceneSurfaceDescriptor {
  readonly kind: SceneSurfaceKind;
  readonly flatness: number;
  readonly textureEnergy: number;
  readonly periodicity: ScenePeriodicityDescriptor;
  readonly reflectivity: SceneReflectivityDescriptor;
  readonly dominantRgb: readonly [number, number, number];
  readonly meanLuma: number;
  readonly chromaMean: number;
  readonly isNeutral: boolean;
}

export interface SceneNativeRoiMask {
  readonly box: ScenePixelBox;
  readonly alpha: Uint8Array;
}

/**
 * Lazy mask handle: retains compact working-grid or ROI-scoped alpha in memory and produces
 * native-resolution full or ROI masks on demand with optional edge-guided refinement.
 */
export interface ScenePartMaskHandle {
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly nativeWidth: number;
  readonly nativeHeight: number;
  readonly maskSha256: string;
  readonly regionId?: string;
  readonly alreadyGrown?: true;
  resolveWorkingMask(): Uint8Array;
  resolveNativeMask(sourceNative?: RgbaImage): Uint8Array;
  resolveNativeRoiMask(roi: ScenePixelBox, sourceNativeCrop?: RgbaImage): Uint8Array;
  readonly nativeRoi: SceneNativeRoiMask | null;
  readonly retainedBytes: number;
}

export type ScenePartProvenance =
  | 'tier0-classical'
  | 'tier0-corner'
  | 'tier0-hole'
  | 'tier0-margin-mark'
  | 'tier0-plane'
  | 'tier1-sam'
  | 'tier1-pane-lattice'
  | 'tier1-mark-stroke'
  | 'tier1-auto-hardware'
  | 'tier1-person-selection'
  | 'tier1-capability-mask'
  | 'tier1-delivery-gate'
  | 'derived';

export type ScenePartScoreKind = 'classical' | 'predicted-iou' | 'detector-confidence' | 'derived';

export interface ScenePart {
  readonly name: ScenePartName;
  readonly kind: ScenePartKind;
  readonly label: string;
  readonly tier: 0 | 1;
  readonly bounds: ScenePartBounds;
  readonly coverage: number;
  readonly confidence: number;
  readonly scoreKind: ScenePartScoreKind;
  readonly provenance: ScenePartProvenance;
  readonly unreliable?: true;
  readonly surface: SceneSurfaceDescriptor;
  readonly mask: ScenePartMaskHandle;
  readonly markCore?: Uint8Array;
  readonly markTargets?: readonly GroundedMarkTarget[];
  readonly writeScope?: MatteWriteScope;
  readonly parentName?: ScenePartName;
  readonly grid?: Readonly<{ gridId: string; row: number; col: number; rows: number; cols: number }>;
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}

/** Stable 1-based numbered overlay entry pairing a pick number with its grounded ScenePart. */
export interface NumberedScenePart {
  readonly pick: number;
  readonly part: ScenePart;
}

export interface ScenePartRelation {
  readonly kind: SceneRelationKind;
  readonly subject: ScenePartName;
  readonly object: ScenePartName;
  readonly confidence: number;
  readonly overlapFraction?: number;
  readonly contactBand?: ScenePixelBox;
}

export interface SceneTiltGeometry {
  readonly verticalDegrees: number | null;
  readonly verticalConfidence: number;
  readonly horizontalDegrees: number | null;
  readonly horizontalConfidence: number;
  readonly chosenAxis: 'vertical' | 'horizontal' | null;
  readonly recommendedRollDegrees: number | null;
  readonly axisDivergenceDegrees: number | null;
}

export interface ScenePerspectiveGeometry {
  readonly horizonYFraction: number | null;
  readonly hasPerspectiveSlope: boolean;
  readonly vanishingDivergenceDegrees: number | null;
}

export interface SceneGeometry {
  readonly native: Size;
  readonly working: Size;
  readonly backdrop: 'plain' | 'transparent' | 'scene' | 'uncertain';
  readonly backdropRgb: readonly [number, number, number] | null;
  readonly tilt: SceneTiltGeometry;
  readonly perspective: ScenePerspectiveGeometry;
  readonly partBounds: Readonly<Record<ScenePartName, ScenePartBounds>>;
}

export interface SceneModelTierState {
  readonly tier0Complete: boolean;
  readonly tier0ElapsedMs: number;
  readonly resolvedQueries: readonly string[];
  readonly glassPaneCount: number | null;
  readonly peopleChecked: boolean;
}

/** Raw mask output returned by an on-device SAM 3.1 or segmentation adapter. */
export interface SceneRawSegmentMask {
  readonly alpha: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly score: number;
  readonly scoreKind: 'predicted-iou' | 'detector-confidence';
  readonly regionId?: string;
  readonly unreliable?: true;
  readonly cleanupGuarded?: true;
  readonly alreadyGrown?: true;
  readonly label?: string;
  readonly detectedCount?: number;
  readonly inferredCount?: number;
}

export interface SceneGlassPaneDetection {
  readonly paneCount: number;
  readonly detectedCount: number;
  readonly inferredCount: number;
  readonly bankAlpha: Uint8Array;
  readonly paneBoxes: readonly ScenePixelBox[];
  readonly width: number;
  readonly height: number;
}

/** Optional on-device tool ports invoked lazily during Tier-1 resolution; zero network upload. */
export interface SceneModelTools {
  readonly segmentText?: (text: string, signal: AbortSignal) => Promise<readonly SceneRawSegmentMask[] | null>;
  readonly segmentBox?: (box: SceneNormalizedBox, label: string | undefined, signal: AbortSignal) => Promise<readonly SceneRawSegmentMask[] | null>;
  /** Interactive SAM on foreground/background clicks plus an optional box; null means the segmenter failed. */
  readonly segmentPoints?: (prompt: ScenePointPrompt, label: string | undefined, signal: AbortSignal) => Promise<readonly SceneRawSegmentMask[] | null>;
  readonly countGlassPanes?: (signal: AbortSignal) => Promise<SceneGlassPaneDetection | null>;
  readonly prewarm?: (signal: AbortSignal) => Promise<void>;
  readonly resolvePersonSelection?: (regionKey: string, signal: AbortSignal) => Promise<SceneRawSegmentMask | null>;
  readonly resolveCapabilityMask?: (capabilityId: string, signal: AbortSignal) => Promise<SceneRawSegmentMask | null>;
  /** The device outline of the object an Ask mark points at for a removal (`GeneralImageRemovalSeed`). */
  readonly resolveRemovalSeed?: (signal: AbortSignal) => Promise<SceneRawSegmentMask | null>;
}

export type ScenePartQuery =
  | Readonly<{ kind: 'sam-text'; name: ScenePartName; partKind: ScenePartKind; text: string; within?: PartRef; near?: SceneNormalizedBox; minScore?: number; maxInstances?: number;
      /** Register an instance only if it fits the mask budget without evicting any part; else stop (no part). */
      ifRoom?: true }>
  | Readonly<{ kind: 'sam-box'; name: ScenePartName; partKind: ScenePartKind; box: SceneNormalizedBox; label?: string; minScore?: number }>
  | Readonly<{ kind: 'glass-panes' }>
  /** `box` (working grid) seeds the product prompts as a SAM box prompt; absent, the query is the text-only Tier-1 one. */
  | Readonly<{ kind: 'people-and-products'; productPrompts?: readonly string[]; box?: SceneNormalizedBox;
      /** Register each person/product only if it fits the mask budget without evicting any part; else stop the query. */
      ifRoom?: true }>
  | Readonly<{ kind: 'overlay-text'; texts: readonly string[]; permissionMask?: Uint8Array | null }>
  | Readonly<{ kind: 'mark-component'; name: ScenePartName; box: SceneNormalizedBox }>
  | Readonly<{ kind: 'derive'; name: ScenePartName; partKind: ScenePartKind; operation: 'union' | 'intersect' | 'subtract' | 'invert' | 'dilate' | 'erode' | 'ring' | 'holes-of'; sourceParts: readonly ScenePartName[]; radiusPx?: number }>;

/** Optional request context supplied to `SceneModel.groundPartQuery` for attribute confirmation. */
export interface PartGroundingContext {
  readonly intent?: string;
  readonly goal?: string;
  readonly hasExternalWriteScope?: true;
  readonly nativeMarkRemoval?: true;
  readonly nativeMarkRead?: NativeMarkRead;
}

/** Outcome of grounding one `LayerProgram` `PartQuery` on the device or paired local worker. */
export type PartGroundingResult =
  | Readonly<{ status: 'resolved'; parts: readonly ScenePart[]; unconfirmed?: true }>
  | Readonly<{ status: 'ambiguous'; candidates: readonly ScenePart[]; reason: string }>
  | Readonly<{ status: 'missing'; reason: string }>;

export interface ScenePixelOwnershipMap {
  readonly width: number;
  readonly height: number;
  readonly grid: 'working' | 'native';
  readonly labels: Uint8Array;
  readonly partNames: readonly ScenePartName[];
  partAt(x: number, y: number): ScenePartName | null;
}

export interface ScenePartDescription {
  readonly pick: number;
  readonly name: ScenePartName;
  readonly kind: ScenePartKind;
  readonly label: string;
  readonly bounds: SceneNormalizedBox;
  readonly coverage: number;
  readonly surface: SceneSurfaceKind;
  readonly periodic?: true;
  readonly reflective?: true;
  readonly dominantRgb: readonly [number, number, number];
  readonly confidence: number;
  readonly unreliable?: true;
}

export interface SceneModelDescription {
  readonly version: typeof SCENE_MODEL_VERSION;
  readonly documentRevision: string;
  readonly sourceSha256: string;
  readonly native: Size;
  readonly working: Size;
  readonly backdrop: SceneGeometry['backdrop'];
  readonly backdropRgb: readonly [number, number, number] | null;
  readonly tiltDegrees: number | null;
  readonly tiltAxis: 'vertical' | 'horizontal' | null;
  readonly axisDivergenceDegrees: number | null;
  readonly hasPerspectiveSlope: boolean;
  readonly glassPaneCount: number | null;
  readonly parts: readonly ScenePartDescription[];
  readonly relations: readonly string[];
}

export interface ScenePartCropOptions {
  readonly assetId?: string;
  readonly role?: 'source' | 'candidate';
  readonly paddingPx?: number;
  readonly maxEdge?: number;
  readonly paddingFraction?: number;
}

export interface SceneModelCacheKey {
  readonly documentRevision: string;
  readonly sourceSha256: string;
  readonly maskSha256?: string | null;
}

export interface SceneModelOperationSceneOptions {
  readonly markRemoval?: boolean;
  readonly localSkills?: 'evaluation' | 'qualified';
  readonly localSkillSegmentation?: boolean;
  readonly enabledTypedFamilies?: GeneralImageOperationScene['enabledTypedFamilies'];
}

/**
 * Unified scene understanding built lazily in tiers and cached per document revision.
 * Exposes numbered classical parts, lazy Tier-1 grounding, and a `PartAtlas` view for `resolveMatte`.
 */
export interface SceneModel {
  readonly version: typeof SCENE_MODEL_VERSION;
  readonly documentRevision: string;
  readonly sourceSha256: string;
  readonly source: RgbaImage;
  readonly geometry: SceneGeometry;
  readonly tierState: SceneModelTierState;

  listParts(): readonly ScenePart[];
  listNumberedParts(): readonly NumberedScenePart[];
  listGrids(): readonly PartGridIndex[];
  getGridCell(row: number, col: number, gridId?: string): PartGridCell | null;
  getPart(name: ScenePartName): ScenePart | null;
  /**
   * The cast shadow measured attached to a removal target (working grid, 0/255), or null when none was found.
   * It is not part of the target's matte; a removal zone may include it as `castShadow`.
   */
  getAttachedShadow?(name: ScenePartName): Uint8Array | null;
  /**
   * What an on-device removal of this target takes beside its matte (working grid, 0/255): its sure cast shadow and
   * mirror image, not cut at a search box, and for a candidate the person chose its rim too. Null when there is none or
   * the part is no removal target. Never for a paid call: it can be larger than `getAttachedShadow`, and the area and
   * picture sent are built from that one.
   */
  getLocalRemovalExtra?(ref: PartRef): Uint8Array | null;
  getPartByPick(pick: number): ScenePart | null;
  getPickForPart(name: ScenePartName): number | null;
  getPartsByKind(kind: ScenePartKind): readonly ScenePart[];
  hasPart(name: ScenePartName): boolean;
  listRelations(partName?: ScenePartName): readonly ScenePartRelation[];

  ensurePart(query: ScenePartQuery, signal?: AbortSignal): Promise<readonly ScenePart[]>;
  groundPartQuery(id: PartId, query: PartQuery, signal?: AbortSignal, context?: PartGroundingContext): Promise<PartGroundingResult>;
  registerPart(part: ScenePart): ScenePart;
  attachTools(tools: SceneModelTools): void;

  /** Strict raw person and face clearance, separate from the filtered scene protection parts. */
  markClearsPeople(targets: readonly Uint8Array[], signal: AbortSignal): Promise<boolean>;

  toPartAtlas(sourceNative?: RgbaImage, nativeSilhouetteSize?: Size): PartAtlas;
  resolvePartMask(
    partRef: ScenePartName | PartRef,
    targetSize?: Size,
    roi?: ScenePixelBox,
    sourceNativeCrop?: RgbaImage,
  ): Uint8Array | null;
  getSurfaceFor(partNameOrBox: ScenePartName | SceneNormalizedBox): SceneSurfaceDescriptor | null;
  getFrameFacts(): LocalPhotoFrameFacts | null;
  getCornerRepair(corner: OperationCorner): GeneralImageCornerRepair | null;
  getCornerRepairs(): ReadonlyMap<OperationCorner, GeneralImageCornerRepair>;
  getReplacementLogo(): GeneralImagePixels | null;
  toOperationScene(options?: SceneModelOperationSceneOptions): GeneralImageOperationScene;
  toOperationFacts(options?: SceneModelOperationSceneOptions): GeneralImageOperationFacts;

  partAtPixel(x: number, y: number, grid?: 'working' | 'native'): ScenePart | null;
  partsAtPixel(x: number, y: number, grid?: 'working' | 'native'): readonly ScenePart[];
  classifyPixels(grid?: 'working' | 'native'): ScenePixelOwnershipMap;

  toCompactDescription(): SceneModelDescription;
  toSummaryText(): string;
  extractPartCrop(
    partName: ScenePartName,
    sourceRgba?: RgbaImage,
    options?: ScenePartCropOptions,
  ): GeneralImagePreview | null;
}

export interface BuildSceneModelInput {
  readonly pixels: GeneralImagePixels;
  readonly nativeSize: Size;
  readonly documentRevision: string;
  readonly sourceSha256?: string;
  readonly maskSha256?: string | null;
  readonly logo?: GeneralImagePixels;
  readonly upscaleAvailable?: boolean;
  readonly tools?: SceneModelTools;
}
