/** The six color ranges and their fields. A file of its own: the checks of a draft read it while the readers of words, which reach those checks, still load. */
export const COLOR_RANGES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'] as const;
export type ColorRange = typeof COLOR_RANGES[number];
export type ColorField = `${ColorRange}${'Hue' | 'Saturation' | 'Lightness'}Permille`;
export type ColorRangeValues = Readonly<Record<ColorField, number>>;
export const COLOR_FIELDS = COLOR_RANGES.flatMap(range => [`${range}HuePermille`, `${range}SaturationPermille`, `${range}LightnessPermille`] as const);
export const COLOR_NEUTRAL = Object.freeze(Object.fromEntries(COLOR_FIELDS.map(field => [field, 0]))) as ColorRangeValues;
