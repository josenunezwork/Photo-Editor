import { dimensionText, countNoun } from '@/lib/shell/copyFormat';
import { formatExportBytes } from '@/lib/export/workspace';
import type { SettledExportEncoding } from '@/ui/dialogs/exportEncodingComparisonOwner';

export const EXPORT_ENCODING_COMPARISON_COPY = {
  title: 'Encoding Comparison',
  hold: 'Hold Reference',
  replace: 'Replace Reference',
  clear: 'Clear Reference',
  restore: 'Use Reference Settings',
  reference: 'Reference',
  current: 'Current',
  waiting: 'Wait for a current, settled encoded preview before holding a reference.',
  limit: 'Comparison holds outputs up to 4 megapixels and 8 MiB encoded. Ordinary export limits are unchanged.',
  held: 'Held the settled encoded preview as the reference.',
  cleared: 'Reference cleared.',
  retired: 'Reference released because the source, queue row, scale, scope, output matte or authored metadata changed.',
  failed: 'The browser could not retain this reference. Try holding the settled preview again.',
  displayFailed: 'The browser could not display the held encoding. Clear it or choose Current.',
  restored: 'Reference format and quality restored. Wait for the current preview to settle.',
  restoreRefused: 'Reference settings could not be restored in this export visit.',
  currentPending: 'Current encoded preview is updating or unavailable.',
  disclaimer: 'Compare browser previews in the shared viewport and backdrop. The final export captures and encodes again; preview bytes do not prove identical output or a saved file.',
};

export function exportEncodingDescription(asset: SettledExportEncoding): string {
  const format = asset.format === 'webp' ? 'WebP' : asset.format.toUpperCase();
  const quality = asset.format === 'jpeg' || asset.format === 'webp' || asset.format === 'avif'
    ? ' · ' + Math.round(asset.quality * 100) + '% quality' : ' · lossless';
  return format + quality + ' · ' + dimensionText(asset.width, asset.height) + ' · ' + formatExportBytes(asset.blob.size)
    + ' · ' + (asset.metadataFields ? countNoun(asset.metadataFields, 'metadata field') + ' included' : 'No authored metadata included');
}

export function exportEncodingByteDifference(current: SettledExportEncoding, reference: SettledExportEncoding): string {
  const delta = current.blob.size - reference.blob.size;
  return delta === 0 ? 'Current and Reference have the same encoded byte count.'
    : 'Current is ' + formatExportBytes(Math.abs(delta)) + (delta < 0 ? ' smaller' : ' larger') + ' than Reference.';
}
