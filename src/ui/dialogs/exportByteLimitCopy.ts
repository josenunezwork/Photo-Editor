import { exportLimitText, exportSizeAgainstLimit } from '@/lib/export/exportByteText';

export const EXPORT_BYTE_LIMIT_COPY = {
  title: 'Maximum File Size',
  enable: 'Limit each exported file',
  value: 'Maximum size',
  unit: 'Size unit',
  bytes: 'Bytes',
  kilobytes: 'KB',
  megabytes: 'MB',
  invalid: 'Enter a positive whole number. If the limit is too large, choose a smaller number or unit.',
  composing: 'Finish entering the maximum size before exporting.',
  unlimited: 'No maximum file size.',
  presets: 'Saved presets keep this limit.',
  hint: 'Each file is checked before it downloads. One that is too large stops the export; its quality and size are never changed for you.',
  memory: 'The limit does not make an export lighter on this device.',
  unknown: 'The size of this file is not known yet. It is still checked before it downloads.',
} as const;

export function exportByteLimitSummary(maxBytes: number | undefined): string {
  return maxBytes === undefined ? 'No file size limit.' : `File size limit: ${exportLimitText(maxBytes)}.`;
}

export function exportByteLimitPreview(byteSize: number, maxBytes: number): string {
  return `This file: ${exportSizeAgainstLimit(byteSize, maxBytes)}. The final file is checked again.`;
}

/** The same check against a size estimated from a reduced preview, never presented as the real file. */
export function exportByteLimitEstimate(byteSize: number, maxBytes: number): string {
  return `This file: about ${exportSizeAgainstLimit(byteSize, maxBytes)}. The final file is checked again.`;
}
