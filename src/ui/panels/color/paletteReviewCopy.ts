import { countNoun, gridText } from '@/lib/shell/copyFormat';
import { MAX_SAVED_COLORS, savedPaletteReceiptMessage, type SavedPaletteReceiptCopy } from '@/lib/shell/savedColors';
import type { ColorSamplerDocumentContext, ColorSamplerReadout } from '@/lib/color/colorSamplers';

export const PALETTE_REVIEW_COPY = {
  title: 'Review Saved Palette',
  description: 'Review the captured colors and the resulting Saved palette before applying.',
  reading: 'Reading the clipboard… You can cancel without changing the Saved palette.',
  readRetired: 'The Saved palette changed while the clipboard was being read. Paste again to start a new review.',
  readFailed: 'Could not read the palette from the clipboard.',
  ready: (count: number) => `${countNoun(Math.min(MAX_SAVED_COLORS, Math.max(0, count)), 'captured color')} ready. Review the result, then choose Apply Palette.`,
  stale: 'The Saved palette changed. Recalculate to review the captured colors against its current contents.',
  unavailable: 'Canvas actions are unavailable. Cancel and reopen this review when the editor is ready.',
  unconfirmed: 'Could not confirm the palette change. Check the Saved palette before recalculating or trying again.',
  unchanged: 'The Saved palette is unchanged.',
  changed: 'The Saved palette was updated for this session.',
  undone: 'The previous Saved palette was restored for this session.',
  notificationFailed: 'The palette outcome is shown here; its notification could not be displayed.',
  applying: 'Applying the reviewed palette…',
  apply: 'Apply Palette',
  recalculate: 'Recalculate',
  pasteAgain: 'Paste Again',
  cancel: 'Cancel',
  incoming: 'Captured Colors',
  result: 'Saved Palette After Apply',
  displaced: 'Existing Colors Removed by Apply',
  noDisplacement: 'No existing saved colors will be removed.',
  sessionUndo: 'Undo Palette Change can restore only the previous palette during this session.',
  copyHex: 'Copy HEX',
  reviewSample: 'Save to Palette…',
  sampleCopyFailed: 'Could not copy the captured HEX color.',
  lastPick: 'Last pick',
  sources: { paste: 'Clipboard', contrast: 'Contrast Pair', recent: 'Recent Colors', harmony: 'Harmony', tones: 'Tints & Shades', sample: 'Picker Sample' },
  capacity: (count: number) => `${countNoun(count, 'saved color')} after Apply · capacity ${countNoun(MAX_SAVED_COLORS, 'color')}`,
  omitted: (count: number) => `${countNoun(count, 'input')} will not add a separate slot because of normalization, duplicates, or the ${MAX_SAVED_COLORS}-color limit.`,
  added: (count: number) => `${countNoun(count, 'new color')} added`,
  copied: (hex: string) => `Copied ${hex}.`,
  sampleCopyLabel: (name: string, hex: string) => `Copy “${name}” HEX ${hex.toUpperCase()}`,
  sampleReviewLabel: (name: string, hex: string) => `Review “${name}” color ${hex.toUpperCase()} for the Saved palette`,
} as const;

export function paletteOutcomeMessage(outcome: { status: 'changed' | 'unchanged' | 'unconfirmed'; kind: string; receipt?: SavedPaletteReceiptCopy }): string {
  return outcome.status === 'unconfirmed' ? PALETTE_REVIEW_COPY.unconfirmed
    : outcome.kind === 'intake' && outcome.receipt ? savedPaletteReceiptMessage(outcome.receipt)
    : outcome.status === 'unchanged' ? PALETTE_REVIEW_COPY.unchanged
    : outcome.kind === 'undo' ? PALETTE_REVIEW_COPY.undone : PALETTE_REVIEW_COPY.changed;
}

export function pickerCaptureDescription(sample: ColorSamplerReadout, captured?: ColorSamplerDocumentContext | null): string {
  const source = sample.source === 'merged' ? 'Merged image' : captured?.layerName ? `Layer: ${captured.layerName}` : 'Active layer';
  const size = sample.sampleSize === 1 ? 'Point sample' : `${gridText(sample.sampleSize)} average`;
  const target = sample.target === 'foreground' ? 'Foreground target' : 'Background target';
  const document = captured?.documentName
    ? ` · “${captured.documentName}”${captured.documentRevision === null ? '' : ` · rev ${captured.documentRevision}`}`
    : '';
  return `(${sample.x}, ${sample.y}) · ${source} · ${size} · ${target}${document}`;
}
