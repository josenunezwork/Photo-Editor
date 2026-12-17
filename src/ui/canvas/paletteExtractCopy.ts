import { countNoun } from '@/lib/shell/copyFormat';

/** Toast shown after extracting palette swatches from the current image. */
export function extractedSwatchesToast(count: number): string {
  return 'Extracted ' + countNoun(count, 'color') + ' to swatches';
}
