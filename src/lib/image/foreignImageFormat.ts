/**
 * Image formats Chromium cannot decode itself (HEIC from iPhones, TIFF), sniffed from the first
 * bytes so a mislabelled or extension-less file still routes correctly. This file stays tiny and
 * decoder-free: it is on the open path. The decoders live in `foreignImageDecode.ts`, which is only
 * fetched once such a file is actually opened.
 */
export type ForeignImageFormat = 'heic' | 'tiff';

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

/** Extensions the open path accepts in addition to the browser-decodable ones. */
export const FOREIGN_IMAGE_EXTENSIONS = ['.heic', '.heif', '.tif', '.tiff'] as const;

export function sniffForeignImageFormat(head: Uint8Array): ForeignImageFormat | null {
  if (head.length >= 4) {
    const le = head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2a && head[3] === 0x00;
    const be = head[0] === 0x4d && head[1] === 0x4d && head[2] === 0x00 && head[3] === 0x2a;
    if (le || be) return 'tiff';
  }
  if (head.length >= 12 && String.fromCharCode(...head.subarray(4, 8)) === 'ftyp') {
    const brand = String.fromCharCode(...head.subarray(8, 12));
    // AVIF also uses `mif1` as a compatible brand, but its major brand is `avif`/`avis`, and
    // Chromium decodes it natively, so only a HEIF major brand routes to the HEIC decoder.
    if (HEIF_BRANDS.has(brand)) return 'heic';
  }
  return null;
}

export function hasForeignImageExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return FOREIGN_IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext));
}

const decodable = new WeakMap<File, Promise<File>>();

/**
 * Returns `file` unchanged when the browser can decode it, or a lossless PNG of its first image
 * (same name, `image/png`) when it is HEIC or TIFF. One conversion per `File` object.
 */
export function toBrowserDecodableImageFile(file: File): Promise<File> {
  let pending = decodable.get(file);
  if (!pending) {
    pending = (async () => {
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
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
