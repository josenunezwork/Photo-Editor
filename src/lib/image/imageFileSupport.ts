import { hasForeignImageExtension } from './foreignImageFormat';

export function isSupportedImageFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    file.type.startsWith('image/') ||
    name.endsWith('.png') ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.webp') ||
    name.endsWith('.avif') ||
    hasForeignImageExtension(name)
  );
}

