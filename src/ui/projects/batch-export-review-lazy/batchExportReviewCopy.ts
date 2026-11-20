import type {
  BatchExportFormat,
  BatchExportLongEdgePreset,
  BatchExportNamingPattern,
} from '@/lib/library/batchExportSettings';
import { countNoun } from '@/lib/shell/copyFormat';

export const BATCH_EXPORT_REVIEW_COPY = Object.freeze({
  title: 'Export Selected Photos',
  projectTitle: 'Export Photos',
  description: (count: number) =>
    `Review format, size, quality, and file names for ${countNoun(count, 'selected photo')}. Your choices are remembered on this device.`,
  projectDescription: (count: number) =>
    `Review format, size, quality, and file names for ${countNoun(count, 'photo')}. Your choices are remembered on this device.`,
  scopeLabel: 'Photos to include',
  scopeAll: (count: number) => `All photos (${count.toString()})`,
  scopeEditedKept: (count: number) => `Edited & kept photos (${count.toString()})`,
  scopeSelected: (count: number) => `Selected photos (${count.toString()})`,
  lookContext: (count: number, lookName: string) =>
    `${countNoun(count, 'photo')} with “${lookName}”.`,
  sourceLabel: 'Photo source',
  sourceEdited: 'Edited versions (current appearance)',
  sourceOriginals: 'Original files where available',
  sourceHelp: 'Only photos imported from a linked file keep their original. Photos stored in the project have no stored original and export as currently kept; earlier saved versions stay in each photo’s details.',
  formatLabel: 'Format',
  formats: {
    jpeg: 'JPEG (.jpg)',
    png: 'PNG (.png)',
    webp: 'WebP (.webp)',
  } satisfies Record<BatchExportFormat, string>,
  longEdgeLabel: 'Long-edge size',
  longEdgePresets: {
    full: 'Full size (native dimensions)',
    '4096': '4096 px long edge',
    '2048': '2048 px long edge (web & catalogue)',
    '1600': '1600 px long edge',
    '1080': '1080 px long edge',
    custom: 'Custom long edge…',
  } satisfies Record<BatchExportLongEdgePreset, string>,
  customLongEdgeLabel: 'Custom long edge (px)',
  longEdgeHelp: 'Smaller photos keep their original dimensions without upscaling.',
  qualityLabel: 'Quality',
  qualityValue: (quality: number) => `${quality.toString()}%`,
  losslessNote: 'PNG exports lossless pixels without compression loss.',
  namingLabel: 'Naming pattern',
  namingPatterns: {
    title: 'Photo name — name.ext',
    sku: 'Name files by SKU — sku.ext',
    'project-seq': 'Project + sequence — project_001.ext',
    'title-seq': 'Photo name + sequence — name_001.ext',
    'prefix-title': 'Custom prefix + photo name — prefix_name.ext',
    'prefix-seq': 'Custom prefix + sequence — prefix_001.ext',
  } satisfies Record<BatchExportNamingPattern, string>,
  skuNamingHelp: 'Uses each photo’s matched SKU (adding _2, _3 in product list order), or its photo name when unmatched.',
  includeExportListLabel: 'Also write a list (CSV) of what was exported',
  includeExportListHelp: 'Includes file name, SKU, and pixel size.',
  prefixLabel: 'Custom prefix',
  prefixPlaceholder: 'Enter a filename prefix…',
  previewLabel: 'Filename preview',
  previewMore: (example: string, remaining: number) =>
    remaining > 0 ? `${example} (+${countNoun(remaining, 'more file')})` : example,
  cancel: 'Cancel',
  saveToFolder: 'Save to Folder…',
  zip: 'Download as One ZIP',
  folderError: 'Could not open that folder for writing. Try another folder or download a ZIP.',
  folderWriteUnavailable: 'This browser could not open the file for writing.',
  zipWriteFailed: 'The ZIP could not recover from a write failure.',
  zipFileNameTooLong: 'The filename is too long for the ZIP.',
  zipStorageUnavailable: 'This browser could not open temporary storage for the ZIP. Check site storage permissions and try again.',

  confirm: (count: number) => `Export ${countNoun(count, 'Photo', 'Photos')}`,
});
