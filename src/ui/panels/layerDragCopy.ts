import { countNoun } from '@/lib/shell/copyFormat';
import type { LayerDropPosition } from '@/model/EditorValueTypes';

export const LAYER_DRAG_COPY = {
  retired: 'The layers changed. Start the drag again.',
  cancelled: 'Drag canceled. Nothing moved.',
  duplicated: 'Duplicated.',
  notDuplicated: 'Nothing was duplicated.',
  movingDestination: 'A group can’t move inside itself.',
} as const;

export function layerDragDestinationText(count: number, name: string, position: LayerDropPosition, copies = false): string {
  const subject = count > 1 ? countNoun(count, 'layer') + ' ' : '';
  return (copies ? 'Duplicate ' : 'Move ') + subject + (position === 'inside' ? 'into' : position) + ' “' + name + '”';
}

/** On the plate at the drop line; the spoken sentence names the layers too. */
export function layerDropPlateText(name: string, position: LayerDropPosition, copies: boolean): string {
  if (position === 'inside') return copies ? 'Copy into group' : 'Into group';
  return (copies ? 'Copy ' + position : position === 'above' ? 'Above' : 'Below') + ' “' + name + '”';
}

export function layerDragActionText(action: 'delete' | 'duplicate' | 'group', count: number, name: string): string {
  const subject = count > 1 ? countNoun(count, 'layer') : '“' + name + '”';
  if (action === 'group') return 'Group ' + subject;
  return (action === 'duplicate' ? 'Duplicate ' : 'Delete ') + subject;
}

export function layerClipLineText(name: string, baseName: string, clipped: boolean): string {
  return clipped ? 'Release “' + name + '” from “' + baseName + '”' : 'Clip “' + name + '” to “' + baseName + '”';
}

export function layerClipPlateText(baseName: string, clipped: boolean): string {
  return clipped ? 'Release clip' : 'Clip to “' + baseName + '”';
}
