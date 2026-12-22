import { hasUndecodedRawExtension, RAW_SNIFF_BYTES, sniffForeignImageFormat } from './foreignImageFormat';
import { isTiffSignature } from './openableImageFile';

/**
 * A camera RAW whose container is a TIFF, of a kind the RAW decoder does not read (CR2, PEF). Its first image is
 * usually a thumbnail of a few hundred pixels, which the TIFF decoder would open as if it were the photo.
 * Told by the extension, never by the camera's name alone: an ordinary TIFF saved by a camera maker's own software
 * carries that name too. A file that is a DNG inside goes to the RAW decoder under any name.
 */
export async function isUnreadableRawTiff(file: File): Promise<boolean> {
  if (!hasUndecodedRawExtension(file.name)) return false;
  try {
    if (!isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) return false;
    return sniffForeignImageFormat(new Uint8Array(await file.slice(0, RAW_SNIFF_BYTES).arrayBuffer())) !== 'raw';
  } catch {
    // A file that cannot be read is the decoder's to report.
    return false;
  }
}
