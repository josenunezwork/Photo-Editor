import { formatMegapixels } from '@/lib/library/projectStats';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

type PhotoVersionSources = Pick<LibraryDocumentRef, 'versions' | 'originalHandle' | 'originalFolder'>;

/** A kept linked original (file handle, or its desktop folder-grant twin) counts as one earlier version. */
export function hasLinkedOriginal(ref: Pick<LibraryDocumentRef, 'originalHandle' | 'originalFolder'>): boolean {
  return Boolean(ref.originalHandle || ref.originalFolder);
}

export function earlierVersionCount(ref: PhotoVersionSources): number {
  return (ref.versions?.length ?? 0) + (hasLinkedOriginal(ref) ? 1 : 0);
}

/** Matched shop SKU, falling back to the product handle when a list row has no SKU. */
export function projectPhotoProductLabel(ref: Pick<LibraryDocumentRef, 'product'>): string | null {
  return ref.product?.sku?.trim() || ref.product?.handle?.trim() || null;
}

const MEGAPIXEL_DISPLAY_FLOOR = 12_000_000;

/**
 * Compact one-line photo metadata for a project grid card (`1000 × 1000 px` for web and catalogue
 * assets under 12 MP, `24 MP` for camera originals at or above 12 MP, plus `V<n>` when the photo
 * has an earlier version and is not already labelled as look-kept) so cards stay photo-first.
 */
export function projectPhotoCardMetaLine(
  ref: Pick<LibraryDocumentRef, 'width' | 'height'> & PhotoVersionSources,
  options?: { readonly hideVersion?: boolean },
): string | null {
  const validSize = Number.isFinite(ref.width) && ref.width > 0
    && Number.isFinite(ref.height) && ref.height > 0;
  const pixels = validSize ? ref.width * ref.height : 0;
  const sizeLabel = !validSize
    ? null
    : pixels >= MEGAPIXEL_DISPLAY_FLOOR
      ? formatMegapixels(pixels)
      : dimensionText(Math.round(ref.width), Math.round(ref.height));
  const earlierVersions = options?.hideVersion ? 0 : earlierVersionCount(ref);
  const versionTag = earlierVersions > 0 ? `V${(earlierVersions + 1).toString()}` : null;
  if (sizeLabel && versionTag) return `${sizeLabel} · ${versionTag}`;
  return sizeLabel ?? versionTag;
}

export function projectPhotoCardTooltip(
  ref: Pick<LibraryDocumentRef, 'title' | 'width' | 'height' | 'product'> & PhotoVersionSources,
): string {
  const parts = [ref.title];
  const productLabel = projectPhotoProductLabel(ref);
  if (productLabel) parts.push(productLabel);
  if (ref.product?.title && ref.product.title !== productLabel) parts.push(ref.product.title);
  if (Number.isFinite(ref.width) && ref.width > 0 && Number.isFinite(ref.height) && ref.height > 0) {
    parts.push(dimensionText(Math.round(ref.width), Math.round(ref.height)));
  }
  const earlierVersions = earlierVersionCount(ref);
  if (earlierVersions > 0) {
    parts.push(countNoun(earlierVersions + 1, 'saved version'));
  }
  return parts.join(' · ');
}
