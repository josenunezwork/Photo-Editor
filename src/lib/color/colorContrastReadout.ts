import { ColorContrastRating, ColorContrastControlMeta, displayColor } from '@/lib/color/colorContrast';


export function colorContrastReadoutMeta(
  foregroundHex: string,
  backgroundHex: string,
  ratioText: string,
  rating: ColorContrastRating
): ColorContrastControlMeta {
  const foreground = displayColor(foregroundHex, 'foreground');
  const background = displayColor(backgroundHex, 'background');
  const description = contrastRatingDescription(rating);

  return {
    ariaLabel: 'Foreground ' + foreground + ' on background ' + background + ' contrast ' + ratioText + ', ' + rating,
    tooltip: 'FG ' + foreground + ' / BG ' + background + ': contrast ' + ratioText + ' - ' + description +
      '. AA starts at 4.5:1; AAA starts at 7:1.',
  };
}
export function contrastRatingDescription(rating: ColorContrastRating): string {
  if (rating === 'AAA') {
    return 'passes WCAG AAA for normal text';
  }

  if (rating === 'AA') {
    return 'passes WCAG AA for normal text';
  }

  return 'below AA contrast for normal text';
}
