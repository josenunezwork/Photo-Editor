import { hexToRgba, normalizeHexColor, srgbToLinearChannel } from './color';

export type ColorContrastRating = 'Low' | 'AA' | 'AAA';

export interface ColorContrastSummary {
  ratio: number;
  ratioText: string;
  rating: ColorContrastRating;
}

/** Accessible name and hover text for one contrast control. */
export interface ColorContrastControlMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface ReadableSuggestionMeta extends ColorContrastControlMeta {
  color: string;
  rating: ColorContrastRating;
  ratioText: string;
}

function formatHexForDisplay(hex: string): string | null {
  return normalizeHexColor(hex)?.toUpperCase() ?? null;
}

function displayColor(hex: string, role: 'foreground' | 'background'): string {
  return formatHexForDisplay(hex) ?? 'invalid ' + role + ' color';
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
  // Floor, never round: a readout must not show a threshold (4.5, 7) the rating has not reached.
  if (ratio >= 10) {
    return Math.floor(ratio + 1e-9).toFixed(0) + ':1';
  }

  return (Math.floor(ratio * 10 + 1e-9) / 10).toFixed(1) + ':1';
}

export function colorContrastSummary(foregroundHex: string, backgroundHex: string): ColorContrastSummary {
  const ratio = colorContrastRatio(foregroundHex, backgroundHex);

  return {
    rating: colorContrastRating(ratio),
    ratio,
    ratioText: formatContrastRatio(ratio),
  };
}

/** Black or white, whichever contrasts more; black wins a tie. */
function mostReadable(summaryFor: (candidate: string) => ColorContrastSummary): { color: string; summary: ColorContrastSummary } {
  const black = { color: '#000000', summary: summaryFor('#000000') };
  const white = { color: '#FFFFFF', summary: summaryFor('#FFFFFF') };
  return black.summary.ratio >= white.summary.ratio ? black : white;
}

export function readableForegroundSuggestionMeta(backgroundHex: string): ReadableSuggestionMeta {
  const best = mostReadable((color) => colorContrastSummary(color, backgroundHex));
  const background = displayColor(backgroundHex, 'background');

  return {
    ariaLabel: 'Set foreground to readable ' + best.color + ' for background ' + background,
    color: best.color,
    rating: best.summary.rating,
    ratioText: best.summary.ratioText,
    tooltip: 'Use ' + best.color + ' as the foreground on ' + background + ' (' + best.summary.ratioText + ', ' + best.summary.rating + ').',
  };
}

export function readableBackgroundSuggestionMeta(foregroundHex: string): ReadableSuggestionMeta {
  const best = mostReadable((color) => colorContrastSummary(foregroundHex, color));
  const foreground = displayColor(foregroundHex, 'foreground');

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
): ColorContrastControlMeta {
  const foreground = displayColor(foregroundHex, 'foreground');
  const background = displayColor(backgroundHex, 'background');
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
  const foreground = displayColor(foregroundHex, 'foreground');
  const background = displayColor(backgroundHex, 'background');

  return 'FG ' + foreground + ' on BG ' + background + ' - contrast ' + ratioText + ' (' + rating + ')';
}

export function colorContrastCopyMeta(
  foregroundHex: string,
  backgroundHex: string,
  ratioText: string,
  rating: ColorContrastRating,
): ColorContrastControlMeta {
  const foreground = displayColor(foregroundHex, 'foreground');
  const background = displayColor(backgroundHex, 'background');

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
): ColorContrastControlMeta {
  const foreground = displayColor(foregroundHex, 'foreground');
  const background = displayColor(backgroundHex, 'background');

  return {
    ariaLabel: 'Copy CSS color tokens for foreground ' + foreground + ' on background ' + background,
    tooltip: 'Copy CSS variables for FG ' + foreground + ' / BG ' + background + ' with ' + ratioText + ' ' + rating + ' contrast',
  };
}

export function colorContrastSavePairMeta(foregroundHex: string, backgroundHex: string): ColorContrastControlMeta {
  const foreground = displayColor(foregroundHex, 'foreground');
  const background = displayColor(backgroundHex, 'background');

  return {
    ariaLabel: 'Save contrast pair foreground ' + foreground + ' and background ' + background,
    tooltip: 'Save FG ' + foreground + ' and BG ' + background + ' to the Saved palette',
  };
}
