import { hexToRgba, normalizeHexColor, srgbToLinearChannel } from './color';

export type ColorContrastRating = 'Low' | 'AA' | 'AAA';

export interface ColorContrastSummary {
  ratio: number;
  ratioText: string;
  rating: ColorContrastRating;
}

export interface ColorContrastReadoutMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface ColorContrastCopyMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface ColorContrastCssTokensMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface ColorContrastSavePairMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface ReadableForegroundSuggestionMeta {
  ariaLabel: string;
  color: string;
  rating: ColorContrastRating;
  ratioText: string;
  tooltip: string;
}

export interface ReadableBackgroundSuggestionMeta {
  ariaLabel: string;
  color: string;
  rating: ColorContrastRating;
  ratioText: string;
  tooltip: string;
}

function formatHexForDisplay(hex: string): string | null {
  return normalizeHexColor(hex)?.toUpperCase() ?? null;
}

function contrastRatingDescription(rating: ColorContrastRating): string {
  if (rating === 'AAA') {
    return 'passes WCAG AAA for normal text';
  }

  if (rating === 'AA') {
    return 'passes WCAG AA for normal text';
  }

  return 'below AA contrast for normal text';
}

function relativeLuminance(hex: string): number | null {
  const normalized = normalizeHexColor(hex);

  if (!normalized) {
    return null;
  }

  const color = hexToRgba(normalized);
  return (
    srgbToLinearChannel(color.r) * 0.2126 +
    srgbToLinearChannel(color.g) * 0.7152 +
    srgbToLinearChannel(color.b) * 0.0722
  );
}

export function colorContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const foreground = relativeLuminance(foregroundHex);
  const background = relativeLuminance(backgroundHex);

  if (foreground === null || background === null) {
    return 1;
  }

  const lighter = Math.max(foreground, background);
  const darker = Math.min(foreground, background);
  return (lighter + 0.05) / (darker + 0.05);
}

export function colorContrastRating(ratio: number): ColorContrastRating {
  if (ratio >= 7) {
    return 'AAA';
  }

  if (ratio >= 4.5) {
    return 'AA';
  }

  return 'Low';
}

export function formatContrastRatio(ratio: number): string {
  if (ratio >= 10) {
    return ratio.toFixed(0) + ':1';
  }

  return ratio.toFixed(1) + ':1';
}

export function colorContrastSummary(foregroundHex: string, backgroundHex: string): ColorContrastSummary {
  const ratio = colorContrastRatio(foregroundHex, backgroundHex);

  return {
    rating: colorContrastRating(ratio),
    ratio,
    ratioText: formatContrastRatio(ratio),
  };
}

export function readableForegroundSuggestionMeta(backgroundHex: string): ReadableForegroundSuggestionMeta {
  const candidates = ['#000000', '#FFFFFF'].map((color) => ({
    color,
    summary: colorContrastSummary(color, backgroundHex),
  }));
  const best = candidates[0].summary.ratio >= candidates[1].summary.ratio ? candidates[0] : candidates[1];
  const background = formatHexForDisplay(backgroundHex) ?? 'invalid background color';

  return {
    ariaLabel: 'Set foreground to readable ' + best.color + ' for background ' + background,
    color: best.color,
    rating: best.summary.rating,
    ratioText: best.summary.ratioText,
    tooltip: 'Use ' + best.color + ' as the foreground on ' + background + ' (' + best.summary.ratioText + ', ' + best.summary.rating + ').',
  };
}

export function readableBackgroundSuggestionMeta(foregroundHex: string): ReadableBackgroundSuggestionMeta {
  const candidates = ['#000000', '#FFFFFF'].map((color) => ({
    color,
    summary: colorContrastSummary(foregroundHex, color),
  }));
  const best = candidates[0].summary.ratio >= candidates[1].summary.ratio ? candidates[0] : candidates[1];
  const foreground = formatHexForDisplay(foregroundHex) ?? 'invalid foreground color';

  return {
    ariaLabel: 'Set background to readable ' + best.color + ' for foreground ' + foreground,
    color: best.color,
    rating: best.summary.rating,
    ratioText: best.summary.ratioText,
    tooltip:
      'Use ' + best.color + ' as the background behind ' + foreground + ' (' + best.summary.ratioText + ', ' + best.summary.rating + ').',
  };
}

export function colorContrastReadoutMeta(
  foregroundHex: string,
  backgroundHex: string,
  ratioText: string,
  rating: ColorContrastRating,
): ColorContrastReadoutMeta {
  const foreground = formatHexForDisplay(foregroundHex) ?? 'invalid foreground color';
  const background = formatHexForDisplay(backgroundHex) ?? 'invalid background color';
  const description = contrastRatingDescription(rating);

  return {
    ariaLabel: 'Foreground ' + foreground + ' on background ' + background + ' contrast ' + ratioText + ', ' + rating,
    tooltip:
      'FG ' + foreground + ' / BG ' + background + ': contrast ' + ratioText + ' - ' + description +
      '. AA starts at 4.5:1; AAA starts at 7:1.',
  };
}

export function colorContrastCopyText(
  foregroundHex: string,
  backgroundHex: string,
  ratioText: string,
  rating: ColorContrastRating,
): string {
  const foreground = formatHexForDisplay(foregroundHex) ?? 'invalid foreground color';
  const background = formatHexForDisplay(backgroundHex) ?? 'invalid background color';

  return 'FG ' + foreground + ' on BG ' + background + ' - contrast ' + ratioText + ' (' + rating + ')';
}

export function colorContrastCopyMeta(
  foregroundHex: string,
  backgroundHex: string,
  ratioText: string,
  rating: ColorContrastRating,
): ColorContrastCopyMeta {
  const foreground = formatHexForDisplay(foregroundHex) ?? 'invalid foreground color';
  const background = formatHexForDisplay(backgroundHex) ?? 'invalid background color';

  return {
    ariaLabel: 'Copy contrast summary for foreground ' + foreground + ' on background ' + background,
    tooltip: 'Copy FG ' + foreground + ' / BG ' + background + ' contrast ' + ratioText + ' (' + rating + ')',
  };
}

export function colorContrastCssTokensText(
  foregroundHex: string,
  backgroundHex: string,
  ratioText: string,
  rating: ColorContrastRating,
): string {
  const foreground = formatHexForDisplay(foregroundHex) ?? '#000000';
  const background = formatHexForDisplay(backgroundHex) ?? '#FFFFFF';

  return [
    ':root {',
    '  --gimpshop-fg: ' + foreground + ';',
    '  --gimpshop-bg: ' + background + ';',
    '}',
    '',
    '.gimpshop-color-pair {',
    '  color: var(--gimpshop-fg);',
    '  background: var(--gimpshop-bg);',
    '}',
    '',
    '/* Contrast: ' + ratioText + ' (' + rating + ') */',
  ].join('\n');
}

export function colorContrastCssTokensMeta(
  foregroundHex: string,
  backgroundHex: string,
  ratioText: string,
  rating: ColorContrastRating,
): ColorContrastCssTokensMeta {
  const foreground = formatHexForDisplay(foregroundHex) ?? 'invalid foreground color';
  const background = formatHexForDisplay(backgroundHex) ?? 'invalid background color';

  return {
    ariaLabel: 'Copy CSS color tokens for foreground ' + foreground + ' on background ' + background,
    tooltip: 'Copy CSS variables for FG ' + foreground + ' / BG ' + background + ' with ' + ratioText + ' ' + rating + ' contrast',
  };
}

export function colorContrastSavePairMeta(foregroundHex: string, backgroundHex: string): ColorContrastSavePairMeta {
  const foreground = formatHexForDisplay(foregroundHex) ?? 'invalid foreground color';
  const background = formatHexForDisplay(backgroundHex) ?? 'invalid background color';

  return {
    ariaLabel: 'Save contrast pair foreground ' + foreground + ' and background ' + background,
    tooltip: 'Save FG ' + foreground + ' and BG ' + background + ' to the Saved palette',
  };
}
