import { resolvedFontWeight, type TextStylePatch, type TextStylePreset, type TextToolStyleOptions } from './textStylePresets';

export function textStylePatchToToolOptions(patch: TextStylePatch): TextToolStyleOptions {
  return {
    textAlign: patch.align,
    textBold: resolvedFontWeight(patch) >= 600,
    textFontFamily: patch.fontFamily,
    textFontSize: patch.fontSize,
    textItalic: patch.italic,
    textLetterSpacing: patch.letterSpacing,
    textLineHeight: patch.lineHeight,
  };
}

export function textStylePatchMatchesToolOptions(
  patch: TextStylePatch,
  options: TextToolStyleOptions,
  color: string
): boolean {
  return (
    patch.align === options.textAlign &&
    (resolvedFontWeight(patch) >= 600) === options.textBold &&
    patch.fontFamily === options.textFontFamily &&
    patch.fontSize === options.textFontSize &&
    patch.italic === options.textItalic &&
    patch.letterSpacing === options.textLetterSpacing &&
    patch.lineHeight === options.textLineHeight &&
    patch.color.toLowerCase() === color.toLowerCase()
  );
}

/**
 * The style these settings come from. A ready-made one is known by its lettering alone: its size and spacing differ on
 * every photo, it has two inks, and a Hero made larger or set to the right by hand is still a Hero.
 */
export function textStyleInUse<Preset extends TextStylePreset>(presets: readonly Preset[], options: TextToolStyleOptions, color: string): Preset | undefined {
  return presets.find((preset) => (preset.ready
    ? textStylePatchMatchesToolOptions({ ...preset.patch, align: options.textAlign, color, fontSize: options.textFontSize, letterSpacing: options.textLetterSpacing }, options, color)
    : textStylePatchMatchesToolOptions(preset.patch, options, color)));
}
