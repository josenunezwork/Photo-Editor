import { hasForeignImageExtension } from './foreignImageFormat';
import { isRasterImageFileName } from './openableImageFile';

/**
 * MIME types the open path decodes (Chromium's own decoders, the TIFF decoder, HEIC). A blanket
 * `image/*` admitted GIMP `.xcf`, which then failed decode as "empty or damaged".
 */
const SUPPORTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/png', 'image/apng', 'image/x-png', 'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/webp', 'image/gif',
  'image/bmp', 'image/x-bmp', 'image/x-ms-bmp', 'image/avif', 'image/tiff', 'image/tif', 'image/x-tiff',
  'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence', 'image/x-icon', 'image/vnd.microsoft.icon',
]);

/** A drawing: placed as shapes, not decoded as a photo, so it is not one of the types above. A packed `.svgz` is not read. */
export const isSvgFile = ({ name, type }: Pick<File, 'name' | 'type'>): boolean => /\.svg$/i.test(name) || (type.toLowerCase() === 'image/svg+xml' && !/\.svgz$/i.test(name));

/** A drawing copied as its text, as Figma's and Inkscape's "Copy as SVG" give it. */
export function svgFileFromText(text: string, name: string): File | null {
  return /^\s*(?:<\?xml[^>]*>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>[]*>\s*)*<svg[\s>]/i.test(text) ? new File([text], `${name}.svg`, { type: 'image/svg+xml' }) : null;
}

/** Whether a held file's type alone promises it will open; `.xcf` is an image the drop refuses. */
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
