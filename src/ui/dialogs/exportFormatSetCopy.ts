import type { ExportFormat } from '@/lib/export/exportFormats';
import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportFileDescriptor } from './exportFormatSetModel';
import { exportSettingSummary } from './exportWorkspaceCopy';

export const EXPORT_FORMAT_SET_COPY = {
  title: 'Also save as',
  plan: 'Files to Export',
  hint: 'The main format is always exported; each extra format you tick is added for every size.',
  // One sentence stays beside the checkboxes; the rest is the group's description and tooltip.
  details: 'The preview and file size show the main format only. Extra formats reset when you reopen.',
  tooMany: 'Select sizes and formats that produce at most ' + countNoun(8, 'file') + ' before exporting. No files are dropped automatically.',
  noneSelected: 'Tick at least one size to export.',
  collision: 'Two files would have the same name. Give each size a different suffix.',
  metadata: 'Author and copyright go only into the formats that can hold them.',
  quality: 'This quality is used for every JPEG and WebP you export here.',
  noMetadata: 'No author or copyright',
  metadataIncluded: 'Author and copyright included',
  pending: 'Wait for the current export to finish before changing delivery formats',
} as const;

export const exportDeliveryFormatLabel = (format: ExportFormat) => format === 'webp' ? 'WebP' : format.toUpperCase();
export const exportPrimaryFormatLabel = (format: ExportFormat) => exportDeliveryFormatLabel(format) + ' · Main';
export const exportCompanionFormatLabel = (format: ExportFormat) => 'Also export ' + exportDeliveryFormatLabel(format);
export const exportFileSettingSummary = (scope: string, target: ExportFileDescriptor) =>
  exportSettingSummary(scope, target.format, target.background, target.quality ?? 1, target.bitDepth);
