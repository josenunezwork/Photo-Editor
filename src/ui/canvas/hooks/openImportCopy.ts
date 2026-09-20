/** Native picker descriptors and file-route messages share one supported-format contract. */
export const OPEN_FILE_ACCEPT_TYPES: FilePickerAcceptType[] = [
  { description: 'Images', accept: { 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/webp': ['.webp'] } },
  { description: 'GIMPshop documents', accept: { 'application/x-gimpshop': ['.gimpshop'] } },
  { description: 'OpenRaster documents', accept: { 'image/openraster': ['.ora'] } },
  { description: 'Photoshop documents', accept: { 'image/vnd.adobe.photoshop': ['.psd', '.psb'] } },
  { description: 'GIMPshop projects', accept: { 'application/x-gimpshop-project': ['.gimpshoproj'] } },
];

/** HTML accepts a comma-separated string, unlike File System Access descriptors. */
export const OPEN_FILE_INPUT_ACCEPT = '.gimpshoproj,.gimpshop,.ora,.psd,.psb,application/x-gimpshop-project,application/x-gimpshop,image/openraster,image/vnd.adobe.photoshop,image/png,image/jpeg,image/webp,image/*';

export const UNSUPPORTED_OPEN_FILE_MESSAGE = 'This file type is not supported. Open an image, .gimpshop, .ora, .psd/.psb, or .gimpshoproj file.';

export function unsupportedDropMessage(count: number): string {
  return `${count.toString()} unsupported file${count === 1 ? ' was' : 's were'} not opened.`;
}
