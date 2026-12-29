import { exportSizeAgainstLimit } from './exportByteText';
import { EXPORT_FAILED_COPY } from './exportFailedCopy';
import { WEBP_REFUSAL_COPY } from './webpRefusalCopy';

export const EXPORT_DELIVERY_COPY = {
  failed: EXPORT_FAILED_COPY,
  stalled: 'The export stopped responding. Your photo is unchanged and no download was requested. Try again.',
  beforeDownload: 'The export could not finish. Your photo is unchanged and no download was requested. Review the settings and try again.',
  unconfirmed: 'The editor could not confirm the download request. Your photo is unchanged. Check your downloads before trying again.',
  sourceChanged: 'The photo changed before this export. No download was requested for this file. Review the current photo before exporting again.',
  publicationWarning: 'The editor requested the download. Check your browser’s downloads for the file.',
  invalidMaximum: 'The file size limit is invalid. Enter a positive whole number of bytes and try again.',
  unavailable: 'The export tools are still loading. Your photo is unchanged. Try again in a moment.',
  activeTextEdit: 'Apply or cancel your text edit before exporting.',
  deepUnavailable: 'This device cannot export at 16-bit color. Your photo is unchanged. Choose 8-bit to export here.',
  ...WEBP_REFUSAL_COPY,
  reducedToFit: (finished: string, size: string) => `${finished}. The size was reduced to ${size}, the largest that can be saved.`,
  smaller: (finished: string, size: string, source: string) => `${finished}. ${size}, smaller than the ${source}.`,
  deepNative: '16-bit TIFF exports use the photo’s original size. Keep that size or choose 8-bit to resize the export.',
  canceled: 'Export canceled. Your photo is unchanged.',
  tooLarge: (size: number, limit: number) => `This file is ${exportSizeAgainstLimit(size, limit)}, so it was not downloaded. Lower the quality or size, or raise the limit.`,
} as const;

/** Why a photo was not saved as WebP. Each tells the person what to do, and PNG or JPEG always works. */
export const WEBP_REFUSALS: readonly string[] = Object.values(WEBP_REFUSAL_COPY);

/** The encoder refuses in its worker, which passes back only the sentence, so the sentence identifies it. */
export const isWebpRefusal = (error: unknown): error is Error => error instanceof Error && WEBP_REFUSALS.includes(error.message);
/** True also where a message about several files quotes the sentence. */
export const isWebpRefusalText = (text: string | null | undefined): boolean => WEBP_REFUSALS.some((sentence) => text?.includes(sentence) === true);
