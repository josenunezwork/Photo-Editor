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
