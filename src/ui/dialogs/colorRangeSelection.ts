import { clampColorRangeFeather, clampColorRangeThreshold, colorRangeReference, type ColorRangeSettings } from '@/lib/color/colorRange';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { applyFeatherRadius, type Selection } from '@/model/Selection';
import { selectByColor } from '@/tools/select/fuzzy';

/**
 * The shared GIMP-style Color Range math used by both the reviewed dialog and
 * MenuBar's parameterized headless command path.
 */
export function colorRangeSelectionFromPixels(
  pixels: PixelBuffer,
  settings: ColorRangeSettings,
): Selection {
  const selection = selectByColor(pixels, colorRangeReference(settings.color), {
    antialias: settings.antialias,
    criterion: settings.criterion,
    threshold: clampColorRangeThreshold(settings.threshold),
  });

  return applyFeatherRadius(selection, clampColorRangeFeather(settings.feather), true);
}
