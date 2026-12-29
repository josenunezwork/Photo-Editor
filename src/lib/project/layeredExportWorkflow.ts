import { workingRoomBytes } from '@/lib/platform/workingRoom';
import type { Document } from '@/model/Document';

/** Layered export review carries immutable metadata; encoded bytes stay with native delivery. */
const MAX_REVIEWED_LAYERED_EXPORT_BYTES = 512 * 1024 * 1024;
/** No higher than 2 GB, where the Photoshop format ends. */
export const reviewedLayeredExportLimitBytes = () => workingRoomBytes(MAX_REVIEWED_LAYERED_EXPORT_BYTES, 2 * 1024 ** 3 - 1);
export type LayeredExportMode = 'openraster' | 'flattened-openraster' | 'photoshop' | 'svg';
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
  /** SVG only: the selected layers, cut to what they show, in place of the whole page. */
  readonly selectedLayersOnly?: boolean;
  readonly reviewPrepared?: (details: LayeredExportDetails) => Promise<'download' | 'discard'>;
  /** Closing or replacing a review revokes delivery even after its decision resolves. */
  readonly signal?: AbortSignal;
}
export type LayeredExportResult =
  | Readonly<{ status: 'not-requested'; reason: string }>
  | Readonly<{ status: 'discarded' }>
  | Readonly<{ status: 'download-requested' | 'download-unconfirmed'; details: LayeredExportDetails }>;
export type LayeredExportAction = (fileName?: string, options?: LayeredExportOptions) => Promise<LayeredExportResult>;

/** Capture names while the source document is held; reference reports never consult a later document. */
export function namedLayeredExportWarnings(document: Document, warnings: readonly LayeredExportWarning[]): readonly LayeredExportWarning[] {
  return warnings.map(warning => {
    const layer = document.layers.find(candidate => candidate.id === (warning.layerId ?? warning.path));
    return Object.freeze(layer ? { ...warning, layerId: layer.id, layerName: layer.name } : { ...warning });
  });
}
