export const GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA = 'general-image-localized-quality-v1' as const;
export const GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS = /*#__PURE__*/ Object.freeze({ views: 17, findings: 12, findingViews: 4, observationCharacters: 400 });
export interface GeneralImageQualityEvidenceCapability { readonly version: typeof GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA; readonly ready: boolean }
export interface GeneralImageQualityBox { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface GeneralImageQualityView {
  readonly viewId: string;
  readonly previewIndex: number;
  readonly assetId: string;
  readonly role: 'source' | 'candidate';
  readonly kind: 'individual-full' | 'native-detail' | 'sheet-triage';
  readonly width: number;
  readonly height: number;
  readonly sourceRect: GeneralImageQualityBox | null;
  readonly scale: 'native' | 'downsampled';
  readonly previewSha256: string;
}
export interface GeneralImageQualityReviewIdentity {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly reviewUnitId: string;
  readonly sourceSha256: string;
  readonly candidateSha256: string;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
}
export interface GeneralImageQualityReviewContext extends GeneralImageQualityReviewIdentity {
  readonly version: typeof GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA;
  readonly detailAvailability: 'available' | 'unavailable';
  readonly views: readonly GeneralImageQualityView[];
  readonly viewSetDigest: string;
}
export const GENERAL_IMAGE_QUALITY_CATEGORIES = ['matte-edge', 'contact', 'geometry', 'lighting', 'texture', 'duplication', 'assembly', 'text-logo', 'composition', 'other'] as const;
export const GENERAL_IMAGE_QUALITY_ORIGINS = ['introduced', 'inherited', 'context-conflict', 'intentional-or-valid', 'uncertain'] as const;
export const GENERAL_IMAGE_QUALITY_DISPOSITIONS = ['defect', 'nonissue', 'uncertain'] as const;
export const GENERAL_IMAGE_QUALITY_SEVERITIES = ['none', 'minor', 'major', 'critical'] as const;
export const GENERAL_IMAGE_QUALITY_CONFIDENCES = ['low', 'medium', 'high'] as const;
export const GENERAL_IMAGE_QUALITY_INTERVENTIONS = ['none', 'local-compositing', 'bounded-image-repair', 'regenerate', 'request-evidence'] as const;
/** A source-coordinate location describes evidence and never supplies executable edit support. */
export interface GeneralImageQualityFinding {
  readonly requirementId: string;
  readonly viewIds: readonly string[];
  readonly bbox: GeneralImageQualityBox;
  readonly category: typeof GENERAL_IMAGE_QUALITY_CATEGORIES[number];
  readonly sourceObservation: string;
  readonly candidateObservation: string;
  readonly origin: typeof GENERAL_IMAGE_QUALITY_ORIGINS[number];
  readonly disposition: typeof GENERAL_IMAGE_QUALITY_DISPOSITIONS[number];
  readonly severity: typeof GENERAL_IMAGE_QUALITY_SEVERITIES[number];
  readonly confidence: typeof GENERAL_IMAGE_QUALITY_CONFIDENCES[number];
  readonly suggestedIntervention: typeof GENERAL_IMAGE_QUALITY_INTERVENTIONS[number];
}
export interface GeneralImageQualityEvidence {
  readonly version: typeof GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA;
  readonly viewSetDigest: string;
  readonly findings: readonly GeneralImageQualityFinding[];
}
export interface GeneralImageQualityCoverage {
  readonly individualFullView: boolean;
  readonly nativeDetail: boolean;
  readonly wholeNativeView: boolean;
  readonly nativeDetailRects: readonly GeneralImageQualityBox[];
  readonly sheetTriage: boolean;
  readonly detailUnavailable: boolean;
}
