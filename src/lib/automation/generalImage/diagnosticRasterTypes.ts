import type { GeneralImageAsset, GeneralImageExperimentDiagnostic, GeneralImageInspectionRect, GeneralImageProgramReport, GeneralImagePreview } from './types';

export const GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA = 'diagnostic-raster-v1' as const;
export const GENERAL_IMAGE_DIAGNOSTIC_RASTER_DIGEST_DOMAIN = 'general-image-diagnostic-raster-v1' as const;
export const GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS = /*#__PURE__*/ Object.freeze({ maxCropEdge: 512, maxRetained: 2, maxLabelCharacters: 120, maxEncodingCharacters: 300 } as const);
export interface GeneralImageDiagnosticRasterCapability {
  readonly version: typeof GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA;
  readonly ready: boolean;
  readonly maxCropEdge: 512;
  readonly maxRetained: 2;
}
export interface GeneralImageDiagnosticRasterProposal {
  readonly kind: 'diagnostic-raster';
  readonly program: string;
  readonly explanation: string;
  readonly rect: GeneralImageInspectionRect;
  readonly label: string;
  readonly encoding: string;
}
/** Captured original assets are browser-owned transport, never model-selected inputs. */
export interface GeneralImageDiagnosticRasterRequest {
  readonly version: typeof GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceDigest: string;
  readonly assets: readonly GeneralImageAsset[];
  readonly program: string;
  readonly rect: GeneralImageInspectionRect;
  readonly label: string;
  readonly encoding: string;
}
/** Serialized descriptors describe issued observations; only the host registry admits evidence. */
export interface GeneralImageDiagnosticRasterDescriptor {
  readonly version: typeof GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA;
  readonly id: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceDigest: string;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly permissionDigest: string | null;
  readonly rect: GeneralImageInspectionRect;
  readonly width: number;
  readonly height: number;
  readonly rasterDigest: string;
  readonly label: string;
  readonly encoding: string;
}
export interface GeneralImageDiagnosticRasterRecord extends GeneralImageDiagnosticRasterDescriptor {
  readonly rgbaBase64: string;
  readonly report: GeneralImageProgramReport;
}
export type GeneralImageDiagnosticRasterResult =
  | Readonly<{ kind: 'diagnostic-raster'; record: GeneralImageDiagnosticRasterRecord }>
  | Readonly<{ kind: 'refused'; diagnostic: GeneralImageExperimentDiagnostic }>;

export interface GeneralImageDiagnosticRasterPreviewPair {
  readonly id: string;
  readonly source: GeneralImagePreview | null;
  readonly map: GeneralImagePreview;
}

/** Retirement revokes this diagnostic epoch without cancelling the surrounding task. */
export interface GeneralImageDiagnosticRasterRetireRequest {
  readonly version: typeof GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceDigest: string;
}
export interface GeneralImageDiagnosticRasterRetireResult extends GeneralImageDiagnosticRasterRetireRequest { readonly retired: true }
