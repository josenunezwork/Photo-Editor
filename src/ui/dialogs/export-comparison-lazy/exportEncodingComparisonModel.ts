import type { SettledExportEncoding } from '@/ui/dialogs/exportEncodingComparisonOwner';

export const EXPORT_COMPARISON_MAX_PIXELS = 4_000_000;
export const EXPORT_COMPARISON_MAX_BYTES = 8 * 1024 * 1024;

export function exportEncodingFitsComparison(asset: SettledExportEncoding): boolean {
  return Number.isSafeInteger(asset.width) && asset.width > 0
    && Number.isSafeInteger(asset.height) && asset.height > 0
    && asset.width * asset.height <= EXPORT_COMPARISON_MAX_PIXELS
    && asset.blob.size > 0 && asset.blob.size <= EXPORT_COMPARISON_MAX_BYTES;
}

export interface HeldExportEncoding { readonly asset: SettledExportEncoding; readonly url: string }

export function releaseHeldExportEncoding(reference: HeldExportEncoding | null): void {
  if (reference && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(reference.url);
}
