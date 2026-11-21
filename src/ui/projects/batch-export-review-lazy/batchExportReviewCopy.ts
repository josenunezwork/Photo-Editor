import type {
  BatchExportFormat,
  BatchExportLongEdgePreset,
  BatchExportNamingPattern,
} from '@/lib/library/batchExportSettings';
import { countNoun } from '@/lib/shell/copyFormat';

export const BATCH_EXPORT_REVIEW_COPY = Object.freeze({
  title: 'Export Selected Photos',
  projectTitle: 'Export Photos',
  lookTitle: 'Export Kept Photos',
  description: 'Review the export settings. Your choices are remembered on this device.',
  scopeLabel: 'Photos to include',
  scopeOption: (label: string, count: number) => `${label} (${count})`,
  scopeAppearance: (kept: number, needsCheck: number) =>
    `${kept} with a kept look · ${needsCheck} still ${needsCheck === 1 ? 'needs' : 'need'} a check`,
  sourceLabel: 'Photo source',
  sourceEdited: 'Saved project appearance',
  sourceOriginals: 'Linked originals where available',
  savedAppearanceHelp: 'Exports use saved project photos. Drafts and unsaved edits stay out of the export.',
  unsavedPhotos: (count: number) => `${countNoun(count, 'photo')} with unsaved edits`,
  originalFallback: (count: number) => count === 1
    ? '1 photo has no linked original and will use its saved project copy.'
    : `${countNoun(count, 'photo')} have no linked original and will use their saved project copies.`,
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
  saveToFolder: (count: number) => `Save ${countNoun(count, 'Photo', 'Photos')} to Folder…`,
  zip: (count: number) => `Download ${countNoun(count, 'Photo', 'Photos')} as ZIP`,
  folderError: 'Could not open that folder for writing. Try another folder or download a ZIP.',
  folderWriteUnavailable: 'This browser could not open the file for writing.',
  couldNotDecode: (detail: string) => detail ? `Could not read the image pixels. ${detail}` : 'Could not read the image pixels.',
  linkedCompositeMissing: 'The linked document has no saved composite.',
  zipWriteFailed: 'The ZIP could not recover from a write failure.',
  zipFileNameTooLong: 'The filename is too long for the ZIP.',
  zipStorageUnavailable: 'This browser could not open temporary storage for the ZIP. Check site storage permissions and try again.',

  confirm: (count: number) => `Export ${countNoun(count, 'Photo', 'Photos')}`,
});
