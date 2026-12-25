import type { PixelBuffer } from '@/lib/export/exportFormats';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';

import { selectByColor, type SelectByColorReference } from './fuzzy';

/** One more color after the first: its match joins the selection, or is taken out of it. */
export interface ColorSampleReference {
  readonly reference: SelectByColorReference;
  readonly take: boolean;
}

/**
 * Color Range over several colors, in the order they were picked. Matches join by the stronger of the two, not their
 * sum: the soft edges of two near shades would otherwise add up to a hard one.
 */
export function selectByColorSamples(
  source: PixelBuffer,
  reference: SelectByColorReference,
  samples: readonly ColorSampleReference[] = [],
  options: Parameters<typeof selectByColor>[2],
): Selection {
  const first = selectByColor(source, reference, options);
  if (samples.length === 0) return first;
  const { data, height, width } = first;
  for (const sample of samples) {
    const { bounds, data: match } = selectByColor(source, sample.reference, options);
    if (!bounds) continue;
    for (let y = bounds.y; y < bounds.y + bounds.h; y += 1) {
      for (let at = y * width + bounds.x, end = at + bounds.w; at < end; at += 1) {
        const value = sample.take ? 1 - match[at]! : match[at]!;
        if (sample.take ? value < data[at]! : value > data[at]!) data[at] = value;
      }
    }
  }
  return createSelectionFromNormalizedMask(width, height, data);
}
