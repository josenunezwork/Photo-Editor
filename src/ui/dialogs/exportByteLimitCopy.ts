import { exportLimitText } from '@/lib/export/exportByteText';
import { LOWEST_FITTED_QUALITY } from './exportSizeFit';

export const EXPORT_BYTE_LIMIT_COPY = {
  value: 'Largest file',
  unit: 'Size unit',
  kilobytes: 'KB',
  megabytes: 'MB',
  none: 'Any size',
  invalid: 'Enter a size above zero.',
  composing: 'Finish entering the largest file size before exporting.',
  hint: 'Sets Quality to the highest that fits. Each file is checked again before it downloads.',
  finding: 'Finding the quality…',
  fits: 'Fits',
  over: 'Too large',
  fitQuality: 'Fit Quality',
  tooLarge: `Too large even at ${LOWEST_FITTED_QUALITY.toString()}%. Choose a smaller size.`,
  exact: 'Too large. Choose JPEG or WebP, or a smaller size.',
} as const;

export const exportFittedQuality = (percent: number): string => `Fits at ${percent.toString()}% quality`;

/** With several formats the line names the one it speaks of, or the one that is too large. */
export const exportFormatFits = (format: string, percent: number): string => `${format} fits at ${percent.toString()}%`;
export const exportFormatOver = (formats: readonly string[]): string => `${formats.join(' and ')} too large`;

export function exportByteLimitSummary(maxBytes: number | undefined): string {
  return maxBytes === undefined ? 'No file size limit.' : `File size limit: ${exportLimitText(maxBytes)}.`;
}
