/**
 * Pure thumbnail byte-budget and local data-URL validation leaf.
 *
 * Kept free of imports, DOM, and IndexedDB dependencies so both the main page
 * (`libraryRecordGuards`, `thumbnailSizing`, `projectThumbnailCache`) and Web
 * Workers (`projectThumbnail.worker`) can share one definition without pulling
 * `AutomationRoot` or `editor-core` into worker startup.
 */

/** Preview data URL cap, mirrored in `types.ts` doc comments. */
export const MAX_LIBRARY_THUMBNAIL_BYTES = 48 * 1024;

/** The longest edge of a stored picture of a photo with its edits: a card is up to 300 px wide on a screen with two dots to the pixel. */
export const STORED_PICTURE_EDGE = 512;

/** Maximum rendered edge for DPR-sized local project grid thumbnails. */
export const MAX_RENDERED_GRID_THUMBNAIL_EDGE = 1024;

const LOCAL_LIBRARY_THUMBNAIL_DATA_URL = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/iu;
const UTF8_ENCODER = new TextEncoder();

/** Measures a data URL in UTF-8 bytes, matching IndexedDB metadata validation. */
export function libraryThumbnailByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).byteLength;
}

/** `true` only when the encoded data URL is safe to persist in project metadata. */
export function fitsLibraryThumbnailBudget(value: string): boolean {
  return value.length <= MAX_LIBRARY_THUMBNAIL_BYTES
    && (value.length * 3 <= MAX_LIBRARY_THUMBNAIL_BYTES || libraryThumbnailByteLength(value) <= MAX_LIBRARY_THUMBNAIL_BYTES);
}

/**
 * `true` only for a base64 PNG, JPEG or WebP data URL, the formats the local
 * thumbnail pipeline writes. Any other scheme would make an `<img>` fetch. It
 * does not check size: see {@link isBoundedLocalLibraryThumbnail}.
 */
export function isLocalLibraryImageDataUrl(value: string): boolean {
  return LOCAL_LIBRARY_THUMBNAIL_DATA_URL.test(value);
}

/**
 * Returns `true` only when a thumbnail is safe to use as a local Library image
 * source and stays within {@link MAX_LIBRARY_THUMBNAIL_BYTES} UTF-8 bytes.
 */
export function isBoundedLocalLibraryThumbnail(value: unknown): value is string {
  // Base64 data URLs are pure ASCII, so the length guard and anchored regex reject refs and oversized strings without encoding.
  return typeof value === 'string'
    && value.length <= MAX_LIBRARY_THUMBNAIL_BYTES
    && LOCAL_LIBRARY_THUMBNAIL_DATA_URL.test(value);
}
