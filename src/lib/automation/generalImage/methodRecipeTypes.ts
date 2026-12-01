import type { BrandMarkPlacementKind } from './logoPlacement';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';

export { GENERAL_IMAGE_METHOD_LOCAL_REVISION, GENERAL_IMAGE_METHOD_RECIPE_LIMITS } from './methodLocalCatalog';
export type GeneralImageMethodNumberBinding = number | Readonly<{ parameter: string }>;
export type GeneralImageMethodBooleanBinding = boolean | Readonly<{ parameter: string }>;
/** Revision IDs and digests identify required implementations; only a runner's exact catalog match can admit them. */
type Helper<Op extends string, Fields = object> = Readonly<{ op: Op; revision: string; digest: string }> & Readonly<Fields>;
export type GeneralImageMethodRecipeHelper =
  | Helper<'measure-source', { measurement: 'subject-bounds' | 'background' | 'tone' }>
  | Helper<'subject-evidence', { policy: 'plain-or-admitted-matte' | 'admitted-matte' }>
  | Helper<'cutout-subject', { policy: 'admitted-matte'; minimumConfidence: GeneralImageMethodNumberBinding }>
  | Helper<'frame-subject', { margin: GeneralImageMethodNumberBinding; edgeClipped?: 'needs-check' | 'anchor-flush' }>
  | Helper<'background-fill', { mode: 'plain-or-admitted-matte' }>
  | Helper<'shadow', { preserve: GeneralImageMethodBooleanBinding }>
  | Helper<'reference-tone', { profileDigest: string; evidence: GeneralImageMethodReferenceToneEvidence; maximumEv: GeneralImageMethodNumberBinding }>;
type Check<Metric extends string, Scope extends string, Unit extends string, Fields = object> = Readonly<{
  metric: Metric; revision: string; digest: string; scope: Scope; unit: Unit; required: boolean;
}> & Readonly<Fields>;
export type GeneralImageMethodRecipeCheck =
  | Check<'subject-position' | 'subject-fill', 'subject', 'fraction', { tolerance: GeneralImageMethodNumberBinding }>
  | Check<'background-evenness' | 'background-residual', 'background', 'channel-rms', { maximum: GeneralImageMethodNumberBinding }>
  | Check<'tone-clipping', 'output', 'fraction', { maximum: GeneralImageMethodNumberBinding }>
  | Check<'source-preservation', 'subject', 'fraction', { maximum: GeneralImageMethodNumberBinding }>
  | Check<'output-size', 'output', 'pixels'>;
export type GeneralImageMethodRecipeShadow = 'keep' | 'remove' | 'add';
type ExternalReferenceToneEvidence = 'same-product' | 'neutral-reference';
export type GeneralImageMethodReferenceToneEvidence = ExternalReferenceToneEvidence | 'project-photo';
type ReferenceTone = Readonly<{
  mode: 'reference';
  linearRgb: readonly [number, number, number];
  luminance: number;
}>;
export type GeneralImageMethodProjectReferenceTone = Omit<ReferenceTone, 'linearRgb'> & Readonly<{
  evidence: 'project-photo';
  photoId: string;
  /** Null when the photo supports an exposure match but provides no reliable neutral-colour reference. */
  linearRgb: ReferenceTone['linearRgb'] | null;
}>;
export type GeneralImageMethodRecipeTone = Readonly<{ mode: 'preserve' }>
  | (ReferenceTone & Readonly<{ evidence: ExternalReferenceToneEvidence }>)
  | GeneralImageMethodProjectReferenceTone;
export const PROJECT_REFERENCE_MAX_EV = 1;
export type GeneralImageMethodLogoCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
/** Minimum share of the margin-allotted space the product's longer side must reach under `whenTooSmall: 'keep-size'`. */
export const KEEP_SIZE_MIN_FILL = 0.5;
export const GENERAL_IMAGE_METHOD_MARK_LIMITS = Object.freeze({
  maxPngBytes: 32768,
  maxPngBase64Length: 43692,
  maxDimension: 1024,
  minSizeFraction: 0.05,
  maxSizeFraction: 0.35,
  defaultSizeFraction: 0.22,
  maxInsetFraction: 0.15,
  defaultInsetFraction: 0.02,
  minEnlargement: 1,
  maxEnlargement: 1.5,
  defaultEnlargement: 1.25,
  minKeepSizeMinFill: 0.1,
  maxKeepSizeMinFill: 1,
  defaultKeepSizeMinFill: KEEP_SIZE_MIN_FILL,
  /** Maximum distinct human-approved detached margin marks saved into one look. */
  maxApprovedMarginMarks: 24,
  /** Hard combined raw PNG byte cap across all approved detached margin marks in one look. */
  maxApprovedMarginMarkTotalBytes: 98304,
});
export interface GeneralImageMethodReplacementMark {
  /** Base64-encoded straight-alpha RGBA8/sRGB PNG, capped at `GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes` raw bytes. */
  readonly pngBase64: string;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly corner: GeneralImageMethodLogoCorner;
  /** Omitted on saved looks whose historical size and placement are retained. */
  readonly placement?: BrandMarkPlacementKind;
  /** Width as a share of the short edge with canvas-anchor, or of the output width on older looks. */
  readonly size: number;
  /** Corner inset as a share of `min(outputWidth, outputHeight)` (`0..0.15`, default `0.02`); used for both axes unless `insetX`/`insetY` override them. */
  readonly inset?: number;
  /** Horizontal corner inset as a share of `min(outputWidth, outputHeight)` (`0..0.15`). */
  readonly insetX?: number;
  /** Vertical corner inset as a share of `min(outputWidth, outputHeight)` (`0..0.15`). */
  readonly insetY?: number;
}
/** Resolves horizontal and vertical corner inset fractions; a single legacy `inset` applies equally to both axes. */
export function resolveReplacementMarkInsets(
  mark: Pick<GeneralImageMethodReplacementMark, 'inset' | 'insetX' | 'insetY'>,
): { readonly insetX: number; readonly insetY: number } {
  const fallback = mark.inset ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultInsetFraction;
  return {
    insetX: mark.insetX ?? fallback,
    insetY: mark.insetY ?? fallback,
  };
}
export type GeneralImageMethodLogos =
  | Readonly<{ policy: 'keep' }>
  | Readonly<{ policy: 'remove' }>
  | Readonly<{ policy: 'replace'; mark: GeneralImageMethodReplacementMark }>;
export interface GeneralImageMethodApprovedMarginMark {
  /** Base64-encoded straight-alpha RGBA8/sRGB PNG, capped at `GENERAL_IMAGE_METHOD_MARK_LIMITS.maxPngBytes` raw bytes. */
  readonly pngBase64: string;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
}
export type GeneralImageMethodApprovedMarginText = Readonly<{
  /** SHA-256 digest of the canonical approved mark set (`approvedMarginMarkSetDigest`). */
  readonly leaveOut: string;
  /** Distinct plain-PNG templates approved by the person, stored once in canonical `sha256` order. */
  readonly marks: readonly GeneralImageMethodApprovedMarginMark[];
}>;
export type GeneralImageMethodWhenTooSmall = 'needs-check' | 'keep-size';
export type GeneralImageMethodMarginText = 'check' | GeneralImageMethodApprovedMarginText;
export const MAX_METHOD_CAPABILITIES = 2 as const;
export const GENERAL_IMAGE_METHOD_CAPABILITY_LIMITS = Object.freeze({
  maxCapabilities: MAX_METHOD_CAPABILITIES,
  maxIdLength: 64,
  maxNameLength: 80,
  maxSentenceLength: 240,
  maxCodeBytes: 16_384,
  minMemoryBytes: 1_024,
  maxMemoryBytesV1: 64 * 1024 * 1024,
  maxMemoryBytes: 96 * 1024 * 1024,
  minFuel: 1_000,
  maxFuel: 60_000_000,
  minMilliseconds: 10,
  maxMilliseconds: 1_000,
  minChangedFraction: 0.001,
  maxExclusionChangedFraction: 0.25,
  maxSubjectChangedFraction: 0.80,
  maxMeasurementCount: 16,
  maxMeasurementMagnitude: 1_000_000_000,
});
export type GeneralImageMethodCapabilityStdRevision = 'capability-std-v1' | 'capability-std-v2';
export type GeneralImageMethodCapabilityStage = 'pre-subject' | 'post-subject' | 'pre-check';
export type GeneralImageMethodCapabilityInputKind = 'photo-rgba8' | 'photo-and-set-summary';
export type GeneralImageMethodCapabilityOutputKind = 'exclusion-mask' | 'subject-mask' | 'measurement' | 'verdict';
export type GeneralImageMethodCapabilityRegionScope = 'corners' | 'border-band' | 'exterior-only' | 'full-frame';
export interface GeneralImageMethodCapabilityRegionBound {
  readonly scope: GeneralImageMethodCapabilityRegionScope;
  readonly maxChangedFraction: number;
}
export interface GeneralImageMethodCapabilityMeasurementSpec {
  readonly count: number;
  readonly min: number;
  readonly max: number;
}
export interface GeneralImageMethodCapabilityMeasurementPassBand {
  readonly passMin: readonly number[];
  readonly passMax: readonly number[];
}
export interface GeneralImageMethodCapabilityLimits {
  readonly maxCodeBytes: number;
  readonly maxMemoryBytes: number;
  readonly maxFuel: number;
  readonly maxMilliseconds: number;
}
/** Privacy-clean, deterministic capability identity bound inside a saved look (`general-image-method-v6`). */
export interface GeneralImageMethodCapabilityBinding {
  readonly capabilityId: string;
  readonly name: string;
  readonly sentence: string;
  readonly runtime: 'capability-js-v1';
  readonly stdRevision: GeneralImageMethodCapabilityStdRevision;
  readonly runtimeDigest: string;
  readonly stage: GeneralImageMethodCapabilityStage;
  readonly inputKind: GeneralImageMethodCapabilityInputKind;
  readonly outputKind: GeneralImageMethodCapabilityOutputKind;
  readonly regionBound?: GeneralImageMethodCapabilityRegionBound;
  readonly measurementSpec?: GeneralImageMethodCapabilityMeasurementSpec;
  readonly measurementPassBand?: GeneralImageMethodCapabilityMeasurementPassBand;
  readonly limits: GeneralImageMethodCapabilityLimits;
  readonly source: string;
  readonly setReducerSource?: string;
  readonly sourceDigest: string;
  readonly proofDigest: string;
  readonly contentDigest: string;
  /** When explicitly `false`, the step remains bound with its proof but does not execute; omitted or `true` means active. */
  readonly enabled?: boolean;
}
/** Returns true when a bound capability step is active (omitted or `true`); only explicit `false` disables execution. */
export function isMethodCapabilityBindingEnabled(
  binding: Pick<GeneralImageMethodCapabilityBinding, 'enabled'>,
): boolean {
  return binding.enabled !== false;
}
export interface GeneralImageMethodRecipeArtifact {
  readonly kind: 'recipe';
  readonly execution: 'device-local';
  /** Required capability identity is data, never an execution grant. */
  readonly capabilityRevision: string;
  readonly referenceProfileDigest: string | null;
  readonly targetProfile: Readonly<{ width: number; height: number; background: string; tone: GeneralImageMethodRecipeTone; shadow: GeneralImageMethodRecipeShadow }>;
  readonly limits: Readonly<{ steps: number; pixels: number; bytes: number; memoryBytes: number; checks: number; milliseconds: number }>;
  readonly helpers: readonly GeneralImageMethodRecipeHelper[];
  readonly recipe: AutomationRecipe;
  readonly checks: readonly GeneralImageMethodRecipeCheck[];
  readonly onCheckFailure: 'needs-check';
  /**
   * The product noun set at authoring ("bottle", "sneaker"). When the classical routes cannot separate the subject,
   * the local segmenter looks for this noun; a person or animal noun is never accepted.
   */
  readonly subjectPrompt?: string;
  /** Corner brand-mark treatment; omitted on older looks and defaults to keeping a detected mark in its corner. */
  readonly logos?: GeneralImageMethodLogos;
  /** Upper bound on uniform product scale (`1.0..1.5`); defaults to `1.25` when omitted; set `1` to forbid enlargement. */
  readonly maxEnlargement?: number;
  /** What to do when reaching the look's margin would exceed `maxEnlargement`; defaults to `'needs-check'`. */
  readonly whenTooSmall?: GeneralImageMethodWhenTooSmall;
  /** Minimum share of the margin-allotted space a native-size product must fill under `whenTooSmall: 'keep-size'` (`0.1..1`, default `0.5`). */
  readonly keepSizeMinFill?: number;
  /** What to do with detached caption text on the plain margin beside the product; defaults to `'check'`. */
  readonly marginText?: GeneralImageMethodMarginText;
  /** Optional sandboxed engine-written capabilities bound to this look (at most 2, unique per `(stage, outputKind)`). */
  readonly capabilities?: readonly GeneralImageMethodCapabilityBinding[];
}
