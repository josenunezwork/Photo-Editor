import { countNoun, gridText } from '@/lib/shell/copyFormat';
import type { ColorContrastSummary } from '@/lib/color/colorContrast';
import type { CapturedComparisonColor, ComparisonRole } from './capturedColorComparisonModel';

export const CAPTURED_COLOR_COMPARISON_COPY = {
  roles: { text: 'Text Color', background: 'Background Color' },
  latest: 'Last pick',
  pinned: 'Saved pick',
  emptySlot: 'Choose a captured color for this role.',
  choose: 'Choose Capture…',
  replace: 'Replace Capture…',
  clearSlot: 'Clear Capture',
  clear: 'Clear Comparison',
  swap: 'Swap Roles',
  cancelChooser: 'Dismiss Choices',
  refreshChoices: 'Refresh Choices',
  choicesNote: 'This list does not update by itself. Choose Refresh Choices to load your latest picks.',
  emptyChoices: 'No captured colors are available. Close, use the Color Picker on the canvas, then reopen to choose its last pick or a saved pick.',
  frozen: 'Chosen colors stay fixed when you pick again, pin, or edit the image. Use Replace to change one.',
  limitation: 'This compares the two picked colors only, ignoring transparency. It does not measure the image.',
  needPair: 'Choose both captures to preview their contrast and copy a comparison.',
  preview: 'Text on the captured background',
  previewLabel: 'Captured text and background color preview',
  copy: 'Copy Comparison',
  copying: 'Copying Comparison…',
  copied: 'The captured-color comparison was copied.',
  copyFailed: 'Could not confirm the comparison was copied. Check the clipboard before trying again.',
  useForeground: 'Use as Foreground',
  useBackground: 'Use as Background',
  unconfirmed: 'Could not confirm the working color change. Check the foreground or background swatch before trying again.',
  chooserTitle: (role: ComparisonRole, count: number) => `Choose ${role === 'text' ? 'Text Color' : 'Background Color'} · ${countNoun(count, 'capture')}`,
  chooseLabel: (role: ComparisonRole) => `Choose a capture for ${role === 'text' ? 'text color' : 'background color'}`,
  replaceLabel: (role: ComparisonRole) => `Replace the captured ${role === 'text' ? 'text color' : 'background color'}`,
  clearLabel: (role: ComparisonRole) => `Clear the captured ${role === 'text' ? 'text color' : 'background color'}`,
  captureLabel: (color: CapturedComparisonColor) => `“${color.name}” · ${color.hex.toUpperCase()}`,
  reuseLabel: (role: ComparisonRole, color: CapturedComparisonColor, target: 'foreground' | 'background') =>
    `Use ${role === 'text' ? 'text capture' : 'background capture'} “${color.name}” ${color.hex.toUpperCase()} as ${target}`,
  chosen: (role: ComparisonRole, color: CapturedComparisonColor) => `Captured “${color.name}” ${color.hex.toUpperCase()} for ${role === 'text' ? 'text' : 'background'}.`,
  reused: (hex: string, target: 'foreground' | 'background') => `The working ${target} is ${hex.toUpperCase()}; the color is first in Recent.`,
  pick: 'Pick',
  contrastStat: 'Contrast',
  about: 'About this comparison',
  captureDetails: 'Where it was picked',
  slotMenuLabel: (role: ComparisonRole) => `More for ${role === 'text' ? 'text color' : 'background color'}`,
  contrast: (summary: ColorContrastSummary) => `Contrast ${summary.ratioText} · ${summary.rating} · ${summary.rating === 'AAA'
    ? 'passes WCAG AAA for normal text' : summary.rating === 'AA' ? 'passes WCAG AA for normal text' : 'below WCAG AA for normal text'}`,
} as const;

export function comparisonCaptureContext(color: CapturedComparisonColor): string {
  const source = color.source === 'merged' ? 'Merged image' : color.layerName ? `Layer: “${color.layerName}”` : 'Active layer';
  const sample = color.sampleSize === 1 ? 'Point sample' : `${gridText(color.sampleSize)} average`;
  const document = color.documentName ? `“${color.documentName}”` : 'Document name unavailable';
  const revision = color.documentRevision === null ? 'revision unavailable' : `rev ${color.documentRevision}`;
  const target = color.target === 'foreground' ? 'Foreground target' : 'Background target';
  return `(${color.x}, ${color.y}) · ${source} · ${sample} · ${target} · ${document} · ${revision}`;
}

function captureTime(value: number): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? `timestamp ${value}` : date.toLocaleString();
}

export function comparisonCaptureIdentity(color: CapturedComparisonColor): string {
  return [
    color.documentId ? `Document ID: ${color.documentId}` : 'Document identity unavailable',
    color.source === 'layer' ? color.layerId ? `Layer ID: ${color.layerId}` : 'Layer identity unavailable' : null,
    color.capturedAt === null ? 'Capture time unavailable' : `Pinned at ${captureTime(color.capturedAt)}`,
    color.updatedAt !== null && color.updatedAt !== color.capturedAt ? `Updated at ${captureTime(color.updatedAt)}` : null,
  ].filter(Boolean).join(' · ');
}

export function capturedComparisonReport(text: CapturedComparisonColor, background: CapturedComparisonColor, summary: ColorContrastSummary): string {
  return [
    'Captured Color Comparison',
    `Text: ${CAPTURED_COLOR_COMPARISON_COPY.captureLabel(text)}`,
    comparisonCaptureContext(text),
    comparisonCaptureIdentity(text),
    `Background: ${CAPTURED_COLOR_COMPARISON_COPY.captureLabel(background)}`,
    comparisonCaptureContext(background),
    comparisonCaptureIdentity(background),
    CAPTURED_COLOR_COMPARISON_COPY.contrast(summary),
    'AA starts at 4.5:1; AAA starts at 7:1 for normal text.',
    CAPTURED_COLOR_COMPARISON_COPY.limitation,
  ].join('\n');
}
