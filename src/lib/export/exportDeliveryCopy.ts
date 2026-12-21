import { countNoun } from '@/lib/shell/copyFormat';

import { MAX_WEBP_DIMENSION } from './resolution';

export const EXPORT_DELIVERY_COPY = {
  failed: 'The export could not finish. Your photo is unchanged. Check your browser’s downloads before trying again.',
  stalled: 'The export stopped responding. Your photo is unchanged and no download was requested. Try again.',
  beforeDownload: 'The export could not finish. Your photo is unchanged and no download was requested. Review the settings and try again.',
  unconfirmed: 'The editor could not confirm the download request. Your photo is unchanged. Check your downloads before trying again.',
  sourceChanged: 'The photo changed before this export. No download was requested for this file. Review the current photo before exporting again.',
  publicationWarning: 'The editor requested the download. Check your browser’s downloads for the file.',
  invalidMaximum: 'The file size limit is invalid. Enter a positive whole number of bytes and try again.',
  unavailable: 'The export tools are still loading. Your photo is unchanged. Try again in a moment.',
  activeTextEdit: 'Commit or cancel your text edit before exporting.',
  deepUnavailable: 'This device cannot export at 16-bit color. Your photo is unchanged. Choose 8-bit to export here.',
  webpTooLarge: `WebP can be at most ${MAX_WEBP_DIMENSION.toLocaleString('en-US')} px on each side. Choose a smaller size, or save as PNG or JPEG.`,
  reducedToFit: (finished: string, size: string) => `${finished}. The size was reduced to ${size}, the largest that can be saved.`,
  deepNative: '16-bit TIFF exports use the photo’s original size. Keep that size or choose 8-bit to resize the export.',
  canceled: 'Export canceled. Your photo is unchanged.',
  copyFailed: 'The photo could not be copied. Your document is unchanged. Check your browser’s clipboard permission and try again.',
  tooLarge: (size: number, limit: number) => `Encoded file is ${countNoun(size, 'byte')}. The maximum is ${countNoun(limit, 'byte')}. No download was requested. Change the export settings or raise the limit before trying again.`,
} as const;
