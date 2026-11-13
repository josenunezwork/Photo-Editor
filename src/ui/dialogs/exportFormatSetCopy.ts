import type { ExportFormat } from '@/lib/export/encode';
import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportFileDescriptor } from './exportFormatSetModel';
import { exportSettingSummary } from './exportWorkspaceCopy';

export const EXPORT_FORMAT_SET_COPY = {
  title: 'Delivery formats',
  plan: 'Planned Files',
  hint: 'The primary format is always included; companions are added for every selected size.',
  // One sentence stays beside the checkboxes; the rest is the group's description and tooltip.
  details: 'Preview and encoded size describe only the primary format; companions are encoded when you export. Reopening or changing the primary format clears companions; applying a delivery preset restores them.',
  tooMany: 'Select sizes and formats that produce at most ' + countNoun(8, 'file') + ' before exporting. No files are dropped automatically.',
  noneSelected: 'Select at least one queued size before exporting.',
  collision: 'Every file in the full size and format plan must resolve to a unique file name.',
  metadata: 'Metadata goes only into formats that carry it; entries are kept for the rest.',
  quality: 'One quality value applies to every selected lossy format.',
  noMetadata: 'No metadata included',
  metadataIncluded: 'Authored metadata included',
  pending: 'Wait for the current export to finish before changing delivery formats',
} as const;

export const exportDeliveryFormatLabel = (format: ExportFormat) => format === 'webp' ? 'WebP' : format.toUpperCase();
export const exportPrimaryFormatLabel = (format: ExportFormat) => exportDeliveryFormatLabel(format) + ' · Primary';
export const exportCompanionFormatLabel = (format: ExportFormat) => 'Include ' + exportDeliveryFormatLabel(format) + ' companion';
export const exportFileSettingSummary = (scope: string, target: ExportFileDescriptor) =>
  exportSettingSummary(scope, target.format, target.background, target.quality ?? 1, target.bitDepth);
