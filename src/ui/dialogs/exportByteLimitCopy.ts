import { countNoun } from '@/lib/shell/copyFormat';

export const EXPORT_BYTE_LIMIT_COPY = {
  title: 'Maximum File Size',
  enable: 'Limit each exported file',
  value: 'Maximum size',
  unit: 'Size unit',
  bytes: 'Bytes',
  kilobytes: `kB (${countNoun(1_000, 'byte')})`,
  megabytes: `MB (${countNoun(1_000_000, 'byte')})`,
  invalid: 'Enter a positive whole number. If the limit is too large, choose a smaller number or unit.',
  composing: 'Finish entering the maximum size before exporting.',
  unlimited: 'No maximum file size.',
  presets: 'Delivery presets store this choice.',
  hint: 'Each selected file is checked against this maximum after its final encoding and before its download; an oversized file stops the queue, and quality and dimensions are never changed for you.',
  memory: 'This is a delivery limit. The full file is encoded first, so it does not limit memory use.',
  unknown: 'Preview size is unknown for the current settings. The final encoded file will still be checked.',
} as const;

export function exportByteLimitSummary(maxBytes: number | undefined): string {
  return maxBytes === undefined ? 'No file size limit.' : `File size limit: ${countNoun(maxBytes, 'byte')}.`;
}

export function exportByteLimitPreview(byteSize: number, maxBytes: number): string {
  return `Active file preview: ${countNoun(byteSize, 'byte')}, ${byteSize > maxBytes ? 'above' : 'within'} the maximum of ${countNoun(maxBytes, 'byte')}. This is advisory; final encoding is checked again.`;
}

/** The same check against a size estimated from a reduced preview, never presented as the real file. */
export function exportByteLimitEstimate(byteSize: number, maxBytes: number): string {
  return `Estimated file size: about ${countNoun(byteSize, 'byte')}, ${byteSize > maxBytes ? 'above' : 'within'} the maximum of ${countNoun(maxBytes, 'byte')}. Estimated from a reduced preview; the final file is checked again.`;
}
