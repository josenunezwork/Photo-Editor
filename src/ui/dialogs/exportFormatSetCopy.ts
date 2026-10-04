import type { ExportFormat } from '@/lib/export/encode';
import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportFileDescriptor } from './exportFormatSetModel';
import { exportSettingSummary } from './exportWorkspaceCopy';

export const EXPORT_FORMAT_SET_COPY = {
  title: 'Delivery formats',
  plan: 'Planned Files',
  hint: 'The primary format is always included. Choose companions for every selected size, then review the exact files before exporting. Format choices alone request no downloads.',
  preview: 'Preview and encoded size describe only the primary format. Companions are encoded when you export.',
  reset: 'New visits and ordinary primary-format changes clear companion choices. Applying a delivery preset restores its companions; older presets use only their primary format.',
  matte: 'Each file uses the chosen output matte. JPEG uses white when transparency is chosen; PNG and WebP keep transparency.',
  tooMany: 'Select sizes and formats that produce at most ' + countNoun(8, 'file') + ' before exporting. No files are dropped automatically.',
  noneSelected: 'Select at least one queued size before exporting.',
  collision: 'Every file in the full size and format plan must resolve to a unique file name.',
  dimensions: 'Planned dimensions are unavailable until the selected scope has been captured.',
  metadata: 'Metadata is included only in eligible selected formats. Entries remain available when a format cannot carry them.',
  quality: 'One quality value applies to all selected lossy formats. The primary preview uses it only when that format supports quality.',
  noMetadata: 'No metadata included',
  metadataIncluded: 'Authored metadata included',
  pending: 'Wait for the current export to finish before changing delivery formats',
} as const;

export const exportDeliveryFormatLabel = (format: ExportFormat) => format === 'webp' ? 'WebP' : format.toUpperCase();
export const exportPrimaryFormatLabel = (format: ExportFormat) => exportDeliveryFormatLabel(format) + ' · Primary';
export const exportCompanionFormatLabel = (format: ExportFormat) => 'Include ' + exportDeliveryFormatLabel(format) + ' companion';
export const exportFormatSetCount = (selected: number, queued: number) =>
  countNoun(selected, 'selected file') + ' / ' + countNoun(queued, 'prepared file');
export const exportFileSettingSummary = (scope: string, target: ExportFileDescriptor) =>
  exportSettingSummary(scope, target.format, target.background, target.quality ?? 1, target.bitDepth);
