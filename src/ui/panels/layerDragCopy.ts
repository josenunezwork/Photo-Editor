import { countNoun } from '@/lib/shell/copyFormat';
import type { LayerDropPosition } from '@/model/EditorValueTypes';

export const LAYER_DRAG_COPY = {
  retired: 'The layer context changed. Start a new drag from the current stack.',
  cancelled: 'The layer drag was cancelled. No move was requested.',
  movingDestination: 'Choose a destination outside the moving layers and their children.',
} as const;

export function layerDragDestinationText(count: number, name: string, position: LayerDropPosition): string {
  const destination = position === 'inside' ? 'inside group' : position;
  return 'Move ' + countNoun(count, 'selected layer') + ' ' + destination + ' “' + name + '”';
}
