import type { SelectionCombineMode } from '@/model/Selection';

export function subjectSelectionMode(keys: { shiftKey: boolean; altKey: boolean }, fallback: SelectionCombineMode): SelectionCombineMode {
  return keys.shiftKey ? keys.altKey ? 'intersect' : 'add' : keys.altKey ? 'subtract' : fallback;
}

