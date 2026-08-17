import type { BrandPolicyV1, DesignCandidateSpecV1, StudioDigest, StudioSourceBindingV1 } from '../contracts';

/** Metadata-only evidence roles. Image bytes are consumed during capture and never retained here. */
export type StudioEvidenceImageRoleV1 = 'full' | 'preview' | 'before' | 'diff' | 'crop';
export type StudioEvidenceCheckStatusV1 = 'pass' | 'warn' | 'unmeasurable';

export interface StudioEvidenceRectV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface StudioEvidenceImageInputV1 {
  readonly role: StudioEvidenceImageRoleV1;
  readonly width: number;
  readonly height: number;
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  /** Process-local validated capture capability; bytes never appear in caller DTOs. */
  readonly capture: StudioEvidenceCaptureV1;
  /** Crops are labelled by an opaque ordinal only; no document coordinates are disclosed. */
  readonly cropOrdinal?: number;
}

/** Opaque process-local capture capability; only `createStudioEvidenceCaptureV1` can mint it. */
export interface StudioEvidenceCaptureV1 { readonly __studioEvidenceCaptureOpaque?: never; }

export interface StudioEvidenceImageManifestV1 {
  readonly role: StudioEvidenceImageRoleV1;
  readonly digest: StudioDigest;
  readonly width: number;
  readonly height: number;
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly byteLength: number;
  readonly cropOrdinal: number | null;
}

export interface StudioTextBoxFactV1 {
  readonly frame: StudioEvidenceRectV1;
  readonly overflow: boolean | null;
  readonly fontFamily: string | null;
  readonly foregroundColor: string | null;
  /** A sampled, compositor-owned background colour when it is deterministically available. */
  readonly backgroundColor: string | null;
}

export interface StudioSceneFactsV1 {
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly layoutFrames: readonly StudioEvidenceRectV1[];
  readonly textBoxes: readonly StudioTextBoxFactV1[];
  readonly layerTypeCounts: Readonly<Record<'raster' | 'group' | 'adjustment' | 'text' | 'vector', number>>;
  readonly editableLayerCount: number;
  readonly flattenedLayerCount: number;
  readonly safeZones: readonly StudioEvidenceRectV1[];
  readonly sourceCoverageBp: number | null;
  readonly alignmentErrorBp: number | null;
  readonly spacingDeviationBp: number | null;
  readonly usedColors: readonly string[];
  readonly usedFontFamilies: readonly string[];
  /** Completeness is required before a QA category can pass globally. */
  readonly completeness: Readonly<{
    textBoxes: boolean;
    contrast: boolean;
    palette: boolean;
    fontFamilies: boolean;
    layoutFrames: boolean;
    safeZones: boolean;
  }>;
}

export interface StudioColorMetadataV1 {
  readonly workingSpace: 'linear-srgb';
  readonly workingPrecision: 'float16';
  readonly displaySpace: 'srgb';
  readonly sourceProfile: 'embedded' | 'declared-srgb' | 'unmanaged';
  readonly profileFingerprint: StudioDigest | null;
}

export interface StudioEvidenceQaPolicyV1 {
  readonly minimumContrastRatio: number;
  readonly minimumSourceCoverageBp: number;
  readonly maximumAlignmentErrorBp: number;
  readonly maximumSpacingDeviationBp: number;
  readonly maximumFlattenedLayers: number;
}

export interface StudioEvidenceCheckV1 {
  readonly id: 'text-fit' | 'safe-insets' | 'contrast' | 'source-coverage' | 'alignment' | 'spacing' | 'brand-palette' | 'brand-font' | 'editable-structure';
  readonly status: StudioEvidenceCheckStatusV1;
  readonly summary: string;
  readonly measuredValue: number | null;
  readonly threshold: number | null;
}

export interface StudioEvidencePackV1 {
  readonly version: 'studio-evidence-pack-v1';
  readonly source: StudioSourceBindingV1;
  readonly briefDigest: StudioDigest;
  readonly candidateDigest: StudioDigest;
  readonly evidenceDigest: StudioDigest;
  readonly images: readonly StudioEvidenceImageManifestV1[];
  readonly excludedImageDigests: readonly StudioDigest[];
  readonly aggregateByteLength: number;
  readonly aggregateByteBudget: number;
  /** Budget applies only to local raw capture retention; this artifact has no outbound wire claim. */
  readonly captureBudgetScope: 'local-raw-capture-only';
  readonly scene: StudioSceneFactsV1;
  readonly color: StudioColorMetadataV1;
  readonly checks: readonly StudioEvidenceCheckV1[];
  /** This pack never ranks, selects, publishes, or mutates a candidate. */
  readonly authority: 'read-only-advisory';
}

export interface StudioEvidenceBuildInputV1 {
  readonly source: StudioSourceBindingV1;
  readonly briefDigest: StudioDigest;
  readonly candidate: DesignCandidateSpecV1;
  readonly brandPolicy: BrandPolicyV1 | null;
  readonly images: readonly StudioEvidenceImageInputV1[];
  readonly scene: StudioSceneFactsV1;
  readonly color: StudioColorMetadataV1;
  readonly qaPolicy?: Partial<StudioEvidenceQaPolicyV1>;
  readonly aggregateByteBudget?: number;
}
