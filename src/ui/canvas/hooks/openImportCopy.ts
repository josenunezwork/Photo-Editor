/** Native picker descriptors and file-route messages share one supported-format contract. */
import { countNoun } from '@/lib/shell/copyFormat';
import { FOREIGN_IMAGE_EXTENSIONS } from '@/lib/image/foreignImageFormat';
import { RASTER_IMAGE_EXTENSIONS } from '@/lib/image/openableImageFile';
export const OPEN_FILE_ACCEPT_TYPES: FilePickerAcceptType[] = [
  { description: 'Images', accept: { 'image/*': [...RASTER_IMAGE_EXTENSIONS, ...FOREIGN_IMAGE_EXTENSIONS] as `.${string}`[] } },
  { description: 'GIMPshop documents', accept: { 'application/x-gimpshop': ['.gimpshop'] } },
  { description: 'OpenRaster documents', accept: { 'image/openraster': ['.ora'] } },
  { description: 'Photoshop documents', accept: { 'image/vnd.adobe.photoshop': ['.psd', '.psb'] } },
  { description: 'GIMPshop projects', accept: { 'application/x-gimpshop-project': ['.gimpshoproj'] } },
];

/** HTML accepts a comma-separated string, unlike File System Access descriptors. */
export const OPEN_FILE_INPUT_ACCEPT = '.gimpshoproj,.gimpshop,.ora,.psd,.psb,application/x-gimpshop-project,application/x-gimpshop,image/openraster,image/vnd.adobe.photoshop,image/png,image/jpeg,image/webp,.avif,.heic,.heif,.hif,.tif,.tiff,image/avif,image/heic,image/heif,image/tiff,image/*';

export const UNSUPPORTED_OPEN_FILE_MESSAGE = 'This file type can’t be opened. Try a JPEG, PNG, WebP, HEIC or TIFF photo, or a GIMPshop, Photoshop or OpenRaster file.';

export const PLACE_IMAGE_UNAVAILABLE_MESSAGE = 'The image could not be placed.';

export function recentAccessFallbackMessage(name: string): string {
  return `Could not reopen “${name}” automatically. Choose the file again.`;
}

export function unsupportedDropMessage(count: number): string {
  return `${countNoun(count, 'unsupported file')} ${count === 1 ? 'was' : 'were'} not opened.`;
}
