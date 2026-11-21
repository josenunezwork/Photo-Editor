import { dimensionText } from '@/lib/shell/copyFormat';

export function imageResizeWarning(name: string, originalWidth: number, originalHeight: number, width: number, height: number): string {
  return `Editing a smaller copy of “${name}” at ${dimensionText(width, height)}. The ${dimensionText(originalWidth, originalHeight)} original exceeds this device’s image size limit.`;
}
