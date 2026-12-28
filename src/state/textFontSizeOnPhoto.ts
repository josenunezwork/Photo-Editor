import { startingTextFontSize } from '@/model/Layer';

import { MAX_TEXT_FONT_SIZE, MIN_TEXT_FONT_SIZE } from './textFontSizeLimits';

interface PhotoSize { readonly width: number; readonly height: number }

/** What the store knows about the size of the next words. `textFontSizeSetOn` is the size words start at on the photo where the person set one. */
export interface NextTextSize {
  readonly textFontSizeAutomatic: boolean;
  readonly textFontSizeSetOn: number | null;
  readonly toolOptions: { readonly textFontSize: number };
}

/**
 * How large new words are on this photo. A size set by hand holds for photos like the one it was set on; on a larger or
 * smaller one it is as large to the eye, not in pixels: 60 px, a small line on a post, is a speck on 24 megapixels.
 */
export function textFontSizeOnPhoto({ textFontSizeAutomatic, textFontSizeSetOn, toolOptions: { textFontSize } }: NextTextSize, { height, width }: PhotoSize): number {
  const starting = startingTextFontSize(width, height);
  if (textFontSizeAutomatic) return starting;
  if (textFontSizeSetOn === null || textFontSizeSetOn === starting) return textFontSize;
  return Math.max(MIN_TEXT_FONT_SIZE, Math.min(MAX_TEXT_FONT_SIZE, Math.round(textFontSize * starting / textFontSizeSetOn)));
}
