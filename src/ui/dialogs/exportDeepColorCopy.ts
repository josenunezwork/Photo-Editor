/**
 * What Export for Web says about 16-bit TIFF output.
 *
 * ADR 0017 §4 is explicit about the claim this feature is allowed to make: the
 * working pipeline is float16, an RGBA16F texel carries an 11-bit significand,
 * so a 16-bit container holds roughly 11–12 effective bits after sRGB encoding
 * — "strictly better than 8 bits … but it is not 16 independent bits of scene
 * information, and the feature is not described as such". The enabled tooltip
 * used to say "16 bits per channel", which is exactly the description the ADR
 * forbids.
 *
 * The label stays `16-bit`: the container really is 16-bit, and the label names
 * the format, not the quality.
 */
export const EXPORT_DEEP_COLOR_TOOLTIP =
  'Deep color: a 16-bit TIFF with the embedded sRGB profile, at native size. '
  + 'The float16 pipeline fills roughly 11–12 effective bits — better than 8, not 16 independent bits.';

/**
 * Byte-identical to the sentence this option has always shown on an RGBA8
 * fallback engine. `ToggleGroup` folds a disabled option's tooltip into its
 * accessible name, so changing it would move a name the suite matches.
 */
export const EXPORT_DEEP_COLOR_UNAVAILABLE_TOOLTIP =
  "16-bit output needs the float compositing pipeline, which this device's WebGL2 lacks";
