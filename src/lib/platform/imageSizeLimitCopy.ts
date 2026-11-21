import { dimensionText } from '@/lib/shell/copyFormat';

export function imageSizeLimitCopy(label: string, width: number, height: number, limit: number): string {
  return `${label} is ${dimensionText(width, height)}. This device supports up to ${limit} px per side. The original is unchanged. Try a smaller copy.`;
}

export function resizedImageCopy(name: string, originalWidth: number, originalHeight: number, width: number, height: number): string {
  return `Opened a smaller copy of “${name}” at ${dimensionText(width, height)} so it fits on this device. The ${dimensionText(originalWidth, originalHeight)} original is unchanged.`;
}
