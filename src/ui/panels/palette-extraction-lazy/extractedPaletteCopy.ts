import { countNoun } from '@/lib/shell/copyFormat';
import { MAX_SAVED_COLORS } from '@/lib/shell/savedColors';
import type { CapturedImagePalette } from '@/ui/canvas/CanvasActionsContext';

export const EXTRACTED_PALETTE_REVIEW_COPY = {
  candidates: 'Captured Image Colors',
  selectAll: 'Select All',
  clearSelection: 'Clear Selection',
  historical: 'These are captured colors from the labelled image revision. Later image edits do not change this capture.',
  selected: (count: number) => `${countNoun(count, 'selected color')} · kept in extraction order`,
  select: (hex: string, index: number) => `Keep captured color ${index + 1}: ${hex.toUpperCase()}`,
  ready: 'Choose the colors to keep, then review the resulting Saved palette.',
  noneSelected: 'Select at least one captured color to add to Saved.',
  result: 'Saved Palette After Adding',
  displaced: 'Existing Colors Removed by Adding',
  noDisplacement: 'No existing saved colors will be removed.',
  capacity: (count: number, added: number) => `${countNoun(count, 'saved color')} afterward · ${countNoun(added, 'new color')} · capacity ${countNoun(MAX_SAVED_COLORS, 'color')}`,
  sessionUndo: 'Undo Palette Change can restore only the previous palette during this session. This does not create document History.',
  source: (capture: CapturedImagePalette) => `Captured from “${capture.documentName}” · revision ${capture.revision}`,
  sourceId: (id: string) => `Document ID: ${id}`,
} as const;
