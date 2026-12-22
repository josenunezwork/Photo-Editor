import { hasRawImageExtension, RAW_SNIFF_BYTES, sniffForeignImageFormat } from './foreignImageFormat';
import { isTiffSignature } from './openableImageFile';

/**
 * Whether the page can fetch the DNG decoder. ADR 0262 leaves serving it to a separate, reviewed step;
 * turning this on without that step would send every DNG to the TIFF decoder again.
 */
export const RAW_DECODER_SERVED = false;

/**
 * A camera RAW whose container is a TIFF (DNG, NEF, ARW, CR2, PEF). Its first image is usually a
 * thumbnail of a few hundred pixels, which the TIFF decoder would open as if it were the photo.
 * Told by the RAW extension or the DNG version tag, never by the camera's name alone: an ordinary
 * TIFF saved by a camera maker's own software carries that name too.
 */
export async function isUnreadableRawTiff(file: File): Promise<boolean> {
  try {
    if (!isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) return false;
    const dng = sniffForeignImageFormat(new Uint8Array(await file.slice(0, RAW_SNIFF_BYTES).arrayBuffer())) === 'raw';
    return dng ? !RAW_DECODER_SERVED : hasRawImageExtension(file.name);
  } catch {
    // A file that cannot be read is the decoder's to report.
    return false;
  }
}
