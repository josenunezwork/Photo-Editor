import { numberText } from '@/lib/shell/copyFormat';

/** 1 KB = 1,000 bytes, as the size limits count and as Finder shows files; one base, so a file and its limit compare as read. */
const KB = 1_000;
const MB = 1_000_000;

/** To keep a file under its limit, quality is lowered no further than this (or the chosen quality, when lower); then the picture gets smaller. */
export const FILE_SIZE_QUALITY_FLOOR = 60;

/** `'412 KB'`, `'1.20 MB'`: a measured or estimated file size. */
export function formatExportBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return 'Unknown';
  }

  // Units and precision are picked from the rounded value, so 999.7 B reads "1.0 KB" rather than "1000 B".
  const wholeBytes = Math.round(bytes);
  if (wholeBytes < KB) {
    return wholeBytes.toString() + ' B';
  }

  const kilobytes = roundedExportUnit(bytes / KB, 1, 0);
  if (Number(kilobytes) < KB) {
    return kilobytes + ' KB';
  }

  return roundedExportUnit(bytes / MB, 2, 1) + ' MB';
}

/** Fixed text with `smallDigits` below 10 and `largeDigits` once the rounded value reaches 10. */
function roundedExportUnit(value: number, smallDigits: number, largeDigits: number): string {
  const small = value.toFixed(smallDigits);

  return Number(small) < 10 ? small : value.toFixed(largeDigits);
}

/** `'500 KB'`: a limit as set. Always exact, so one that a short unit would round is given in bytes. */
export function exportLimitText(bytes: number): string {
  if (bytes >= MB && bytes % 10_000 === 0) return numberText(bytes / MB, 2) + ' MB';
  if (bytes >= KB && bytes < MB && bytes % 100 === 0) return numberText(bytes / KB, 1) + ' KB';
  return bytes.toLocaleString('en-US') + (bytes === 1 ? ' byte' : ' bytes');
}

/** `'1.20 MB, over the 500 KB limit'`. Sizes that would round to the same words are given in whole bytes. */
export function exportSizeAgainstLimit(bytes: number, maxBytes: number): string {
  const relation = bytes > maxBytes ? ', over the ' : ', within the ';
  return bytes !== maxBytes && formatExportBytes(bytes) === formatExportBytes(maxBytes)
    ? bytes.toLocaleString('en-US') + ' bytes' + relation + maxBytes.toLocaleString('en-US') + '-byte limit'
    : formatExportBytes(bytes) + relation + exportLimitText(maxBytes) + ' limit';
}
