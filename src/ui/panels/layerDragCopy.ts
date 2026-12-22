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

export function layerDragActionText(action: 'delete' | 'duplicate' | 'group', count: number, name: string): string {
  const subject = count > 1 ? countNoun(count, 'layer') : '“' + name + '”';
  if (action === 'group') return 'Group ' + subject;
  // Dropping on Delete opens the same confirmation the button does.
  return action === 'duplicate' ? 'Duplicate ' + subject : 'Delete ' + subject + '…';
}

export function layerClipLineText(name: string, baseName: string, clipped: boolean): string {
  return clipped ? 'Release “' + name + '” from “' + baseName + '”' : 'Clip “' + name + '” to “' + baseName + '”';
}
