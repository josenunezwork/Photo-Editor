import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

/** Structural eligibility only. Opaque source pixels require CC2/CC9's proof. */
export function creativePlainRasterSourceV1(document: Document, layer: Layer): boolean {
  return Number.isSafeInteger(document.width) && document.width > 0
    && Number.isSafeInteger(document.height) && document.height > 0
    && document.selection === null && layer.type === 'raster'
    && layer.visible && !layer.locked && layer.opacity === 1 && layer.blendMode === 'normal'
    && layer.parentId === null && !layer.clipToBelow
    && layer.offset.x === 0 && layer.offset.y === 0 && layer.rotation === 0
    && layer.size.w === document.width && layer.size.h === document.height
    && layer.sourceSize.w === document.width && layer.sourceSize.h === document.height
    && !layer.quad && !layer.hasMask && !layer.blendIf && !layer.smartObject
    && !layer.text && !layer.vector && layer.styles.length === 0;
}
