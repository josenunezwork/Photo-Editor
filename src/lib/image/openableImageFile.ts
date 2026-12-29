/**
 * The one list of single-image file extensions the editor admits, shared by every
 * place a person or the batch CLI picks files: project folder import
 * (`bulkIngest.classifyFileName`), the editor's open/drop routing
 * (`CanvasView.isOpenableFileName` and its picker), the project screen's picker
 * and `scripts/catalogue/methodRun.ts`. Layered and project formats
 * (`.gimpshop`, `.ora`, `.psd`, `.psb`, `.gimpshoproj`) keep their own routing in
 * those callers and are deliberately not listed here.
 *
 * Kept free of imports so it costs nothing in the entry chunk.
 */

/** Extensions Chromium decodes itself (`createImageBitmap` / `<img>`). GIF opens its first frame. */
export const BROWSER_RASTER_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.jpe', '.jfif', '.webp', '.gif', '.bmp', '.avif'] as const;

/** Extensions decoded by the editor's own TIFF decoder (`tiffDecoder.ts`, loaded on demand). */
export const TIFF_IMAGE_EXTENSIONS = ['.tif', '.tiff'] as const;

export const RASTER_IMAGE_EXTENSIONS: readonly string[] = [...BROWSER_RASTER_IMAGE_EXTENSIONS, ...TIFF_IMAGE_EXTENSIONS];

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot).toLowerCase();
}

/** True for a single-image file name the editor can decode, in any letter case. */
export function isRasterImageFileName(name: string): boolean {
  return RASTER_IMAGE_EXTENSIONS.includes(extensionOf(name));
}

/** Classic TIFF byte-order mark plus magic 42 (`II*\0` or `MM\0*`). BigTIFF (43) is not matched. */
export function isTiffSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00)
    || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a);
}

/**
 * Brands of a leading ISO-BMFF `ftyp` box (HEIF, AVIF): the major brand, then the compatible brands
 * found in the bytes given, at most the box's first 256 bytes. Null when the bytes start with no `ftyp`.
 */
export function readFtypBrands(bytes: Uint8Array): { major: string; compatible: string[] } | null {
  const fourCc = (at: number) => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
  if (bytes.length < 12 || fourCc(4) !== 'ftyp') return null;
  const boxSize = Math.min(bytes.length, ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0, 256);
  const compatible: string[] = [];
  for (let at = 16; at + 4 <= boxSize; at += 4) compatible.push(fourCc(at));
  return { major: fourCc(8), compatible };
}

/**
 * The batch CLI (`scripts/catalogue/methodRun.ts`) decodes through `scripts/marketplaceBatch/decode.ts`,
 * which reads JPEG, PNG and WebP bytes only, so it admits the subset of the shared list it can decode.
 * TIFF, GIF, BMP and AVIF there are a follow-up (the TIFF decoder is pure and runs in Node).
 */
export const BATCH_CLI_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.jpe', '.webp'] as const;

/** True for a file name the batch CLI admits: a shared-list image its decoder reads. */
export function isBatchCliImageFileName(name: string): boolean {
  return isRasterImageFileName(name) && (BATCH_CLI_IMAGE_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}
