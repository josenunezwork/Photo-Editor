import { dimensionText } from '@/lib/shell/copyFormat';

export function imageResizeWarning(name: string, originalWidth: number, originalHeight: number, width: number, height: number): string {
  return `Editing a smaller copy of “${name}” at ${dimensionText(width, height)} so it fits on this device. The ${dimensionText(originalWidth, originalHeight)} original is unchanged.`;
}
