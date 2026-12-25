import { clampColorRangeFeather, clampColorRangeThreshold, colorRangeReference, colorRangeSampleReferences, type ColorRangeSettings } from '@/lib/color/colorRange';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { applyFeatherRadius, type Selection } from '@/model/Selection';
import { selectByColorSamples } from '@/tools/select/colorSamples';

/**
 * The shared GIMP-style Color Range math used by both the reviewed dialog and
 * MenuBar's parameterized headless command path.
 */
export function colorRangeSelectionFromPixels(
  pixels: PixelBuffer,
  settings: ColorRangeSettings,
): Selection {
  const selection = selectByColorSamples(pixels, colorRangeReference(settings.color), colorRangeSampleReferences(settings.samples), {
    antialias: settings.antialias,
    criterion: settings.criterion,
    threshold: clampColorRangeThreshold(settings.threshold),
  });

  return applyFeatherRadius(selection, clampColorRangeFeather(settings.feather), true);
}
