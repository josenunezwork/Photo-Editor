import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';

export const geometryEditNotReadyMessage = 'The document is not ready for a geometry change.';
export const geometryEditUnrepresentableMessage = 'This geometry change cannot be represented safely.';
export const geometryEditResourceLimitMessage = 'This geometry change exceeds the checked resource limit.';
export const geometryEditRendererUnavailableMessage = 'The raster renderer is unavailable for this geometry change.';
export const geometryEditDocumentChangedMessage = 'The document changed before the geometry change could start.';
export const geometryEditBusyMessage = 'The editor is busy. Try the geometry change again.';
export const geometryEditRecoveryRequiredMessage = 'Geometry recovery is required.';
export const geometryEditFailedMessage = 'The geometry change could not be applied.';
export const geometryEditSuccessMessage = 'Geometry change applied.';

export function geometryEditCanvasLimitMessage(limit: number): string {
  return `Canvas size exceeds this GPU's ${limit}px texture limit.`;
}

export function geometryEditLayerLimitMessage(limit: number): string {
  return `Layer size exceeds this GPU's ${limit}px texture limit.`;
}

export function geometryEditHistoryLabel(operation: DocumentGeometryOperation): string {
  switch (operation.kind) {
    case 'crop': return 'Crop';
    case 'scale-image': return 'Scale image';
    case 'resize-canvas': return 'Canvas size';
    case 'flip-horizontal': return 'Flip Horizontal';
    case 'flip-vertical': return 'Flip Vertical';
    case 'rotate-90-cw': return 'Rotate 90° CW';
    case 'rotate-90-ccw': return 'Rotate 90° CCW';
  }
}
