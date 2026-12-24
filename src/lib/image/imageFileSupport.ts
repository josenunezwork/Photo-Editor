import { hasForeignImageExtension } from './foreignImageFormat';
import { isRasterImageFileName } from './openableImageFile';

/**
 * MIME types the open path decodes (Chromium's own decoders, the TIFF decoder, HEIC). A blanket
 * `image/*` admitted SVG and GIMP `.xcf`, which then failed decode as "empty or damaged".
 */
const SUPPORTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/png', 'image/apng', 'image/x-png', 'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/webp', 'image/gif',
  'image/bmp', 'image/x-bmp', 'image/x-ms-bmp', 'image/avif', 'image/tiff', 'image/tif', 'image/x-tiff',
  'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence', 'image/x-icon', 'image/vnd.microsoft.icon',
]);

/** Whether a held file's type alone promises it will open; SVG and `.xcf` are images the drop refuses. */
export const isSupportedImageType = (type: string): boolean => SUPPORTED_IMAGE_MIME_TYPES.has(type.toLowerCase());

/**
 * A camera RAW the decoder does not read is refused here by name, whatever type the system gives it: admitted, one RAW beside JPEGs
 * turned a drop on Start into tabs instead of a project. `unsupportedOpenFileMessage` names it as RAW.
 */
export function isSupportedImageFile(file: File): boolean {
  const type = file.type.toLowerCase();
  return SUPPORTED_IMAGE_MIME_TYPES.has(type)
    || isRasterImageFileName(file.name)
    || hasForeignImageExtension(file.name);
}
