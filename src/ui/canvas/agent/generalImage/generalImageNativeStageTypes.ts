import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

/** Encoded coverage is retained once; decoded upload buffers never enter history. */
export interface NativeStageMaskResource {
  readonly retained: readonly Readonly<{ key: object; bytes: number }>[];
  readonly readCoverage: () => Float32Array | null;
}
export interface NativeStageAddedLayer {
  readonly kind: 'added';
  readonly layer: Layer;
  readonly pixels: Uint8Array | null;
  readonly mask: Float32Array | null;
  readonly maskResource?: NativeStageMaskResource;
}
/** Replacement changes cached pixels only; operation-specific sidecar edits require another checked planner. */
export interface NativeStageRasterReplacement {
  readonly kind: 'replace-raster';
  readonly beforeLayer: Layer;
  readonly afterLayer: Layer;
  readonly afterRaw: readonly RawTextureTileSnapshot[];
  readonly previewLayer: Layer;
}
export type NativeStageLayerDelta = NativeStageAddedLayer | NativeStageRasterReplacement;
export interface NativeStagePlan {
  readonly before: Document;
  readonly after: Document;
  readonly deltas: readonly NativeStageLayerDelta[];
  readonly renderDocument: Document;
}
