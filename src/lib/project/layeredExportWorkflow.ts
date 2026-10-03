/** Layered export review carries immutable metadata; encoded bytes stay with native delivery. */
export const MAX_REVIEWED_LAYERED_EXPORT_BYTES = 512 * 1024 * 1024;
export type LayeredExportMode = 'openraster' | 'flattened-openraster' | 'photoshop';
export interface LayeredExportWarning {
  readonly code: string;
  readonly message: string;
  readonly severity: 'compatibility' | 'lossy';
  readonly path?: string;
  readonly layerId?: string;
  readonly layerName?: string;
  readonly baselineViolation?: boolean;
}
export interface LayeredExportDetails {
  readonly documentId: string;
  readonly documentName: string;
  readonly documentRevision: number;
  readonly mode: LayeredExportMode;
  readonly fileName: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly fidelity: 'full' | 'lossy';
  readonly warnings: readonly LayeredExportWarning[];
}
export interface LayeredExportOptions {
  readonly reviewPrepared?: (details: LayeredExportDetails) => Promise<'download' | 'discard'>;
  /** Closing or replacing a review revokes delivery even after its decision resolves. */
  readonly signal?: AbortSignal;
}
export type LayeredExportResult =
  | Readonly<{ status: 'not-requested'; reason: string }>
  | Readonly<{ status: 'discarded' }>
  | Readonly<{ status: 'download-requested' | 'download-unconfirmed'; details: LayeredExportDetails }>;
export type LayeredExportAction = (fileName?: string, options?: LayeredExportOptions) => Promise<LayeredExportResult>;
