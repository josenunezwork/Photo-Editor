import { countNoun } from '@/lib/shell/copyFormat';
import { MAX_SAVED_COLORS } from '@/lib/shell/savedColors';
import type { CapturedImagePalette } from '@/ui/canvas/CanvasActionsContext';

export const EXTRACTED_PALETTE_REVIEW_COPY = {
  candidates: 'Captured Image Colors',
  selectAll: 'Select All',
  clearSelection: 'Clear Selection',
  historical: 'Colors as picked from the image. Later edits do not change them.',
  selected: (count: number) => `${countNoun(count, 'color')} selected`,
  order: 'Colors you keep are added in the order they were picked.',
  howItWorks: 'How it works',
  swatch: (index: number, hex: string, isNew: boolean) => `${index + 1}. ${hex.toUpperCase()}${isNew ? ', new' : ''}`,
  select: (hex: string, index: number) => `Keep captured color ${index + 1}: ${hex.toUpperCase()}`,
  noneSelected: 'Select at least one captured color to add to Saved.',
  result: 'Saved Palette After Adding',
  displaced: 'Existing Colors Removed by Adding',
  noDisplacement: 'No existing saved colors will be removed.',
  capacity: (count: number, added: number) => `${countNoun(count, 'saved color')} afterward · ${countNoun(added, 'new color')} · capacity ${countNoun(MAX_SAVED_COLORS, 'color')}`,
  sessionUndo: 'Undo Palette Change can restore only the previous palette during this session. It is not part of the image’s History.',
  source: (capture: CapturedImagePalette) => `Captured from “${capture.documentName}”.`,
} as const;
