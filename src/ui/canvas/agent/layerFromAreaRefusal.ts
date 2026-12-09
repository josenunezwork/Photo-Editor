import type { Document } from '@/model/Document';
import type { LayerFromAreaRefusalV1 } from './creativePartnerLayerFromArea';

/**
 * The reason the newest “lift this” / “duplicate this” draft was refused, for the document it was refused on. The
 * candidate adapter publishes it as it refuses; Ask reads it to say why in one sentence instead of the generic
 * refusal. Presence only: a reader cannot act on the document through this.
 */
let latest: Readonly<{ document: Document; reason: LayerFromAreaRefusalV1 }> | null = null;

export function publishLayerFromAreaRefusalV1(document: Document, reason: LayerFromAreaRefusalV1 | null): void {
  latest = reason ? Object.freeze({ document, reason }) : null;
}

export function layerFromAreaRefusalForV1(document: Document | null): LayerFromAreaRefusalV1 | null {
  return latest && document && latest.document === document ? latest.reason : null;
}
