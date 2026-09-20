import { formatBytes } from '@/lib/dimensions';

/** Actionable copy for the typed per-document Cloud archive size refusal. */
export function syncArchiveTooLargeErrorText(
  title: string,
  actualBytes: number,
  maxBytes: number,
): string {
  return `“${title}” is too large for Cloud backup (${formatBytes(actualBytes)}; limit ${formatBytes(maxBytes)}). Reduce its size, then retry.`;
}
