import { dimensionText } from '@/lib/shell/copyFormat';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';

export const geometryEditNotReadyMessage = 'The editor isn’t ready for that change yet. Your photo is unchanged. Try again in a moment.';
export const geometryEditUnrepresentableMessage = 'This change could not be applied safely. Your photo is unchanged.';
export const geometryEditResourceLimitMessage = 'This change is too large for this device. Your photo is unchanged.';
export const geometryEditRendererUnavailableMessage = 'The photo display is unavailable right now. Your photo is unchanged. Try again in a moment.';
export const geometryEditDocumentChangedMessage = 'The photo changed before this edit could start, so it was not applied. Try again.';
export const geometryEditBusyMessage = 'The editor is busy. Your photo is unchanged. Try again in a moment.';
/**
 * Every outcome sentence is derived from `geometryEditHistoryLabel` rather than
 * a second table, so the toast, the History row and the Scale Image / Canvas
 * Size dialogs cannot drift apart the way a parallel list of strings would.
 */
export function geometryEditRecoveryRequiredMessage(operation: DocumentGeometryOperation): string {
  // AppShell's blocking recovery guard is already on screen with its Reload
  // control; this sentence agrees with it instead of naming a second remedy.
  return `${geometryEditHistoryLabel(operation)} could not be undone safely. Editing is blocked until you reload.`;
}

export function geometryEditFailedMessage(operation: DocumentGeometryOperation): string {
  return `${geometryEditHistoryLabel(operation)} could not be applied.`;
}

/** Only a resample is announced: at Fit it looks unchanged. A crop, flip, rotation or new canvas shows itself, and ⌘Z undoes it. */
export function geometryEditSuccessMessage(operation: DocumentGeometryOperation): string | null {
  return operation.kind === 'scale-image' ? `${geometryEditHistoryLabel(operation)} applied.` : null;
}

export function geometryEditCanvasLimitMessage(limit: number): string {
  return `The canvas is too large for this device. Your photo is unchanged. Choose up to ${limit} px per side.`;
}

export function geometryEditLayerLimitMessage(limit: number): string {
  return `The layer is too large for this device. Your photo is unchanged. Choose up to ${limit} px per side.`;
}

export function geometryEditHistoryLabel(operation: DocumentGeometryOperation): string {
  switch (operation.kind) {
    case 'crop': return !operation.pastEdges ? 'Crop' : operation.angle ? 'Rotate Image' : 'Reveal All';
    case 'scale-image': return 'Scale image';
    case 'resize-canvas': return 'Canvas size';
    case 'flip-horizontal': return 'Flip Horizontal';
    case 'flip-vertical': return 'Flip Vertical';
    case 'rotate-90-cw': return 'Rotate 90° Right';
    case 'rotate-90-ccw': return 'Rotate 90° Left';
    case 'rotate-180': return geometryEditRotate180Label;
  }
}

export function geometryEditProgressMessage(operation: DocumentGeometryOperation, percent: number): string {
  return `${geometryEditHistoryLabel(operation)} · ${percent}%`;
}
export function geometryEditCancelledMessage(operation: DocumentGeometryOperation): string {
  return `${geometryEditHistoryLabel(operation)} canceled. Nothing changed.`;
}
export function geometryEditMemoryMessage(predicted: string, budget: string): string {
  return `This change needs about ${predicted}, above this device’s ${budget} working memory limit. Choose a smaller size or fewer layers.`;
}

export const geometryEditRotate180Label = 'Rotate 180°';

export const geometryEditProgressTitle = 'Changing Image';

export const geometryEditRestoringMessage = 'Restoring the original image';
export function geometryEditAllocationMessage(width: number, height: number): string {
  return `This device could not prepare a ${dimensionText(width, height)} layer. Your photo is unchanged. Choose a smaller size.`;
}
