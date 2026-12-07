import { isRasterImageFileName } from './openableImageFile';

export function isSupportedImageFile(file: File): boolean {
  return file.type.startsWith('image/') || isRasterImageFileName(file.name);
}

