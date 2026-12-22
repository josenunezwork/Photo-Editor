import { byteSizeAndLimit } from '@/lib/shell/byteFormat';

/** Actionable copy for the typed per-document Cloud archive size refusal. */
export function syncArchiveTooLargeErrorText(
  title: string,
  actualBytes: number,
  maxBytes: number,
): string {
  const [size, limit] = byteSizeAndLimit(actualBytes, maxBytes);
  return `“${title}” is too large for Cloud backup (${size}; limit ${limit}). Reduce its size, then retry.`;
}
