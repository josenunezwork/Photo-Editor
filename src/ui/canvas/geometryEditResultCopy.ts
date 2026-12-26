import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { dimensionText } from '@/lib/shell/copyFormat';
import { geometryEditRotate180Label } from '@/ui/canvas/geometryEditCopy';


export const geometryEditRestoringMessage = 'Restoring the original image';
export function geometryEditAllocationMessage(width: number, height: number): string {
  return `This device could not prepare a ${dimensionText(width, height)} layer. Your photo is unchanged. Choose a smaller size.`;
}
export function geometryEditLayerLimitMessage(limit: number): string {
  return `The layer is too large for this device. Your photo is unchanged. Choose up to ${limit.toLocaleString('en-US')} px per side.`;
}

export function geometryEditHistoryLabel(operation: DocumentGeometryOperation): string {
  switch (operation.kind) {
    case 'crop': return !operation.pastEdges ? 'Crop' : operation.angle ? 'Rotate Image' : 'Reveal All';
    case 'scale-image': return 'Image size';
    case 'resize-canvas': return 'Canvas size';
    case 'flip-horizontal': return 'Flip horizontal';
    case 'flip-vertical': return 'Flip vertical';
    case 'rotate-90-cw': return 'Rotate 90° right';
    case 'rotate-90-ccw': return 'Rotate 90° left';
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

export function geometryEditSuccessMessage(operation: DocumentGeometryOperation, withoutDetail = false): string | null {
  if (operation.kind !== 'scale-image') return null;
  return `Resized to ${dimensionText(operation.width, operation.height)}${withoutDetail ? ' without Detail, which this device can’t do at this size' : ''}.`;
}
export const geometryEditRendererUnavailableMessage = 'The photo display is unavailable right now. Your photo is unchanged. Try again in a moment.';
