/** Drawn skin tones, sRGB 0 to 255, from light to very dark. */
export const SKIN_TONES: readonly (readonly [number, number, number])[] = [
  [250, 224, 210], [238, 198, 176], [226, 178, 148], [204, 152, 118], [172, 120, 86], [141, 92, 62], [112, 72, 50], [84, 54, 40], [60, 38, 29], [42, 28, 23],
];
/** Colors that are no skin: leaves, sky, navy, teal, purple and grays. */
export const OTHER_COLORS: readonly (readonly [number, number, number])[] = [
  [34, 46, 24], [90, 120, 60], [140, 160, 185], [28, 34, 58], [20, 60, 62], [70, 40, 80], [120, 120, 120], [8, 8, 8],
];

/** Vibrance as it was before `evenSkin`, on sRGB-encoded channels from 0 to 1. Stored edits must go on giving this. */
export function olderVibrance(rgb: readonly number[], vibrance: number, saturation = 0): number[] {
  const luma = 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!, grow = Math.max(0, 1 + saturation + vibrance * (1 - (Math.max(...rgb) - Math.min(...rgb))));
  return rgb.map((channel) => Math.min(1, Math.max(0, luma + (channel - luma) * grow)));
}
