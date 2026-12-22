import { dimensionText } from '@/lib/shell/copyFormat';

export function imageSizeLimitCopy(label: string, width: number, height: number, limit: number): string {
  return `${label} is ${dimensionText(width, height)}. This device supports up to ${limit.toLocaleString('en-US')} px per side. The original is unchanged. Try a smaller copy.`;
}
