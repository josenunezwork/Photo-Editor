import { foldSearchText } from '@/lib/library/searchFold';

/** The words of a name as matching compares them: folded, split at anything that is not a letter or a digit. */
export function nameTokens(text: string): string[] {
  return foldSearchText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export function withoutImageExtension(name: string): string {
  return name.trim().replace(/\.(?:jpe?g|png|webp|gif|bmp|tiff?|avif|heic|heif|psd|psb|ora|gates|gimpshop)$/iu, '');
}
