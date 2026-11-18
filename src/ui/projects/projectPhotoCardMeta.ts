import { formatMegapixels } from '@/lib/library/projectStats';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

type PhotoVersionSources = Pick<LibraryDocumentRef, 'versions' | 'originalHandle'>;

export function earlierVersionCount(ref: PhotoVersionSources): number {
  return (ref.versions?.length ?? 0) + (ref.originalHandle ? 1 : 0);
}

/** Matched shop SKU, falling back to the product handle when a list row has no SKU. */
export function projectPhotoProductLabel(ref: Pick<LibraryDocumentRef, 'product'>): string | null {
  return ref.product?.sku ?? ref.product?.handle ?? null;
}

/**
 * Compact one-line camera metadata for a project grid card (`24 MP` or `640 × 480`,
 * plus `V<n>` when the photo has an earlier version) so cards stay photo-first without a tall
 * multi-row metadata block.
 */
export function projectPhotoCardMetaLine(
  ref: Pick<LibraryDocumentRef, 'width' | 'height'> & PhotoVersionSources,
): string | null {
  const validSize = Number.isFinite(ref.width) && ref.width > 0
    && Number.isFinite(ref.height) && ref.height > 0;
  const pixels = validSize ? ref.width * ref.height : 0;
  const sizeLabel = !validSize
    ? null
    : pixels >= 100_000
      ? formatMegapixels(pixels)
      : dimensionText(Math.round(ref.width), Math.round(ref.height), '');
  const earlierVersions = earlierVersionCount(ref);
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
