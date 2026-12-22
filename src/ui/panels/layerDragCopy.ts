import { countNoun } from '@/lib/shell/copyFormat';
import type { LayerDropPosition } from '@/model/EditorValueTypes';

export const LAYER_DRAG_COPY = {
  retired: 'The layers changed. Start the drag again.',
  cancelled: 'Drag canceled. Nothing moved.',
  movingDestination: 'A group can’t move inside itself.',
} as const;

export function layerDragDestinationText(count: number, name: string, position: LayerDropPosition): string {
  const subject = count > 1 ? countNoun(count, 'layer') + ' ' : '';
  return 'Move ' + subject + (position === 'inside' ? 'into' : position) + ' “' + name + '”';
}
