import { MAX_EMBEDDED_ICC_PROFILE_BYTES } from '@/lib/image/documentColorSettings';
import { EMBEDDED_SOURCE_MAX_BYTES } from '@/model/EmbeddedSource';
import { DOCUMENT_LUT_MAX_SIZE } from '@/model/LutAsset';
import { MAX_ARCHIVE_ENTRY_EXPANDED_BYTES } from '@/lib/platform/archiveLimits';
import { MAX_SAVED_SELECTION_BYTES } from '@/model/SavedSelection';
import { EMBEDDED_SOURCE_PREFIX } from './embeddedSourceArchive';

/** Where things lie in a `.gimpshop` file, and how large each may be. */

export const MANIFEST_PATH = 'manifest.json';
export const ARCHIVE_LABEL = '.gimpshop ZIP archive';
export const MAX_PROJECT_MANIFEST_BYTES = 16 * 1024 * 1024;
export const SAVED_SELECTION_ASSET_PREFIX = 'selections/';
export const ADJUSTMENT_AREA_ASSET_PREFIX = 'areas/';
export const LUT_ASSET_PREFIX = 'luts/';
export const MAX_LUT_ARCHIVE_ENTRY_BYTES = DOCUMENT_LUT_MAX_SIZE ** 3 * 3 * Float32Array.BYTES_PER_ELEMENT;
export const UNEXPECTED_EMBEDDED_SOURCE_MESSAGE = 'This .gimpshop file contains an unexpected embedded source entry.';

/** What each archive entry may unpack to. The writer and every reader use this, so none can drift from the others. */
export function projectEntryLimit(profileAsset: string | null, sourceSizes: ReadonlyMap<string, number>): (entryName: string) => number | undefined {
  return (entryName) => entryName === MANIFEST_PATH
    ? MAX_PROJECT_MANIFEST_BYTES
    : entryName === profileAsset
      ? MAX_EMBEDDED_ICC_PROFILE_BYTES
      // A stored selection is bounds-cropped 8-bit by construction, so its
      // entry gets the codec's own ceiling rather than the generic 512 MB
      // archive-entry limit. An adjustment's area may cover the largest picture that opens, so it has no smaller one.
      : entryName.startsWith(SAVED_SELECTION_ASSET_PREFIX)
        ? MAX_SAVED_SELECTION_BYTES
        : entryName.startsWith(ADJUSTMENT_AREA_ASSET_PREFIX)
          ? MAX_ARCHIVE_ENTRY_EXPANDED_BYTES
        : entryName.startsWith(EMBEDDED_SOURCE_PREFIX)
          ? sourceSizes.get(entryName) ?? EMBEDDED_SOURCE_MAX_BYTES
          : entryName.startsWith(LUT_ASSET_PREFIX)
            ? MAX_LUT_ARCHIVE_ENTRY_BYTES
            : undefined;
}
