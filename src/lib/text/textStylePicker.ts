import {
  compactNumber,
  resolvedFontWeight,
  TEXT_STYLE_PRESETS,
  textStyleFontLabel,
  type TextStylePatch,
  type TextStylePreset,
  type TextStylePresetSearchEmptyState,
  textStyleWeightLabel,
  type TextToolStyleOptions,
} from '@/lib/text/textStylePresets';

export function filterTextStylePresets<TPreset extends TextStylePreset>(
  presets: readonly TPreset[],
  query: string
): TPreset[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return [...presets];
  }

  return presets.filter((preset) => textStylePresetTerms(preset).some((term) => term.toLowerCase().includes(normalizedQuery))
  );
}

export function textStylePresetSearchEmptyState(query: string): TextStylePresetSearchEmptyState | null {
  const trimmed = query.trim();

  if (!trimmed) {
    return null;
  }

  return {
    actionLabel: 'Clear Search',
    body: 'No Type Styles match “' + trimmed + '”. Clear Search to show every Type Style.',
    title: 'No matching Type Styles',
  };
}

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

export function textStylePresetTerms(preset: TextStylePreset): string[] {
  const patch = preset.patch;
  const fontSize = compactNumber(patch.fontSize);
  const lineHeight = compactNumber(patch.lineHeight);
  const tracking = compactNumber(patch.letterSpacing);
  const weight = resolvedFontWeight(patch);
  const weightTerms = [textStyleWeightLabel(patch)];

  if (weight !== 400 && weight !== 700 && weight >= 600) {
    weightTerms.push(patch.italic ? 'bold italic' : 'bold');
  }

  return [
    preset.id,
    preset.label,
    textStyleFontLabel(patch.fontFamily),
    patch.fontFamily,
    patch.align,
    ...weightTerms,
    patch.color,
    patch.color.toUpperCase(),
    fontSize,
    fontSize + ' px',
    'size ' + fontSize,
    lineHeight,
    'line ' + lineHeight,
    'line height ' + lineHeight,
    tracking,
    'track ' + tracking,
    'tracking ' + tracking,
    'type style',
    'typography',
  ];
}

export function countTextStylePresets(customPresets: readonly TextStylePreset[]): number {
  return TEXT_STYLE_PRESETS.length + customPresets.length;
}
