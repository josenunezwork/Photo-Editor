/**
 * HEIC/HEIF (iPhone photos), which Chromium cannot decode itself, sniffed from the first bytes so
 * a mislabelled or extension-less file still routes correctly. This file stays tiny and
 * decoder-free (its one import is the import-free `openableImageFile.ts`): it is on the open path. The decoder lives in `foreignImageDecode.ts`, which is only
 * fetched once such a file is actually opened. TIFF is not handled here: it has its own on-demand
 * decoder (`tiffDecoder.ts`, routed by `openableImageFile.ts`).
 */
import { readFtypBrands } from './openableImageFile';

export type ForeignImageFormat = 'heic';

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);
/** `mif1`/`msf1` name the container only: HEVC and AV1 images both use them as a major brand. */
const STRUCTURAL_BRANDS = new Set(['mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);
/** Enough of the file for the `ftyp` compatible brands, which start at byte 16. */
const SNIFF_BYTES = 256;

/** Extensions the editor's open path accepts in addition to the shared single-image list. */
export const FOREIGN_IMAGE_EXTENSIONS = ['.heic', '.heif'] as const;

export function sniffForeignImageFormat(head: Uint8Array): ForeignImageFormat | null {
  const brands = readFtypBrands(head);
  if (!brands || !HEIF_BRANDS.has(brands.major)) return null;
  // Chromium decodes AVIF natively and libheif here cannot, so a structural major brand whose
  // compatible brands name AV1 and no HEVC brand stays with the browser. An `avif`/`avis` major
  // brand never reaches this line.
  if (STRUCTURAL_BRANDS.has(brands.major)
    && brands.compatible.some(brand => AVIF_BRANDS.has(brand))
    && !brands.compatible.some(brand => HEIF_BRANDS.has(brand) && !STRUCTURAL_BRANDS.has(brand))) return null;
  return 'heic';
}

export function hasForeignImageExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return FOREIGN_IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext));
}

const decodable = new WeakMap<File, Promise<File>>();

/**
 * Returns `file` unchanged when the browser can decode it, or a lossless PNG of its first image
 * (same name, `image/png`) when it is HEIC. One conversion per `File` object.
 */
export function toBrowserDecodableImageFile(file: File): Promise<File> {
  let pending = decodable.get(file);
  if (!pending) {
    pending = (async () => {
      const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
      const format = sniffForeignImageFormat(head);
      if (!format) return file;
      const { decodeForeignImageToPngFile } = await import('./foreignImageDecode');
      return decodeForeignImageToPngFile(file, format);
    })();
    decodable.set(file, pending);
    pending.catch(() => { if (decodable.get(file) === pending) decodable.delete(file); });
  }
  return pending;
}
