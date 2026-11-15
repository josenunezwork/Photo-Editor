import type { GeneralImageAsset, GeneralImageExperimentDiagnostic, GeneralImageInspectionRect, GeneralImagePixels, GeneralImagePreview, GeneralImageProgramReport } from './types';

export const GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA = 'diagnostic-candidate-v1' as const;
export const GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_OUTPUT_PREFIX = 'diagnostic-output-' as const;
export const GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_MAP_PREFIX = 'diagnostic-map-' as const;
export const GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_DIGEST_DOMAIN = 'general-image-diagnostic-candidate-raster-v1' as const;
export const GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS = /*#__PURE__*/ Object.freeze({ maxCropEdge: 512, maxRetained: 2, maxLabelCharacters: 120, maxEncodingCharacters: 300 } as const);
export interface GeneralImageDiagnosticCandidateCapability {
  readonly version: typeof GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA;
  readonly ready: boolean;
  readonly maxCropEdge: 512;
  readonly maxRetained: 2;
}
export interface GeneralImageDiagnosticCandidateProposal {
  readonly kind: 'diagnostic-candidate';
  readonly program: string;
  readonly explanation: string;
  readonly rect: GeneralImageInspectionRect;
  readonly label: string;
  readonly encoding: string;
}
/** Browser transport is checked against a live Node output; these fields never grant input authority. */
export interface GeneralImageDiagnosticCandidateSelection {
  readonly outputId: string;
  readonly scopeDigest: string;
  readonly observationRevision: number;
  readonly pixels: GeneralImagePixels;
}
export interface GeneralImageDiagnosticCandidateTarget {
  readonly outputId: string;
  readonly scopeDigest: string;
  readonly observationRevision: number;
  readonly observedPixelDigest: string;
  readonly observedPngDigest: string;
  readonly width: number;
  readonly height: number;
}
export interface GeneralImageDiagnosticCandidateRequest {
  readonly version: typeof GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceDigest: string;
  readonly assets: readonly GeneralImageAsset[];
  readonly selection: GeneralImageDiagnosticCandidateSelection;
  readonly program: string;
  readonly rect: GeneralImageInspectionRect;
  readonly label: string;
  readonly encoding: string;
}
/** Only the host's private read witness and registry admit this descriptive binding. */
export interface GeneralImageDiagnosticCandidateBasis extends Omit<GeneralImageDiagnosticCandidateTarget, 'width' | 'height'> {
  readonly kind: 'original-output';
  readonly basisId: string;
}
export interface GeneralImageDiagnosticCandidateDescriptor {
  readonly version: typeof GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA;
  readonly id: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceDigest: string;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly permissionDigest: string | null;
  readonly basis: GeneralImageDiagnosticCandidateBasis;
  readonly rect: GeneralImageInspectionRect;
  readonly width: number;
  readonly height: number;
  readonly rasterDigest: string;
  readonly label: string;
  readonly encoding: string;
}
export interface GeneralImageDiagnosticCandidateRecord extends GeneralImageDiagnosticCandidateDescriptor {
  readonly rgbaBase64: string;
  readonly report: GeneralImageProgramReport;
}
export type GeneralImageDiagnosticCandidateResult =
  | Readonly<{ kind: 'diagnostic-candidate'; record: GeneralImageDiagnosticCandidateRecord }>
  | Readonly<{ kind: 'refused'; diagnostic: GeneralImageExperimentDiagnostic }>;
export interface GeneralImageDiagnosticCandidatePreviewTriplet {
  readonly recordId: string;
  readonly basisId: string;
  readonly original: GeneralImagePreview;
  readonly observed: GeneralImagePreview;
  readonly map: GeneralImagePreview;
}
/** Retirement only advances the observation cursor; it never changes execution selection or allowances. */
export interface GeneralImageDiagnosticCandidateRetireRequest {
  readonly version: typeof GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceDigest: string;
  readonly throughObservationRevision: number;
}
export interface GeneralImageDiagnosticCandidateRetireResult extends GeneralImageDiagnosticCandidateRetireRequest { readonly retired: true }
