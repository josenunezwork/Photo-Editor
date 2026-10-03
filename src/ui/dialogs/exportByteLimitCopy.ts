import { countNoun } from '@/lib/shell/copyFormat';

export const EXPORT_BYTE_LIMIT_COPY = {
  title: 'Maximum File Size',
  enable: 'Limit each exported file',
  value: 'Maximum size',
  unit: 'Size unit',
  bytes: 'Bytes',
  kilobytes: `kB (${countNoun(1_000, 'byte')})`,
  megabytes: `MB (${countNoun(1_000_000, 'byte')})`,
  invalid: 'Enter a positive whole number whose byte total is within the safe integer range.',
  composing: 'Finish entering the maximum size before exporting.',
  unlimited: 'No maximum file size. This choice is separate from saved presets.',
  hint: 'The same maximum applies to each queued file and is separate from saved presets. Final encoding is checked before requesting its download. An oversized file stops the queue. Adjust settings or the limit manually; quality and dimensions are never changed automatically.',
  memory: 'This is a delivery limit. The full file is encoded first, so it does not limit memory use.',
  unknown: 'Preview size is unknown for the current settings. The final encoded file will still be checked.',
} as const;

export function exportByteLimitSummary(maxBytes: number | undefined): string {
  return maxBytes === undefined ? 'Maximum per file: unlimited.' : `Maximum per file: ${countNoun(maxBytes, 'byte')}.`;
}

export function exportByteLimitPreview(byteSize: number, maxBytes: number): string {
  return `Active file preview: ${countNoun(byteSize, 'byte')}, ${byteSize > maxBytes ? 'above' : 'within'} the maximum of ${countNoun(maxBytes, 'byte')}. This is advisory; final encoding is checked again.`;
}
