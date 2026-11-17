// The classifier is installed with the command palette; the reply wording loads with Ask.
export type ImageEngineFallbackKind = 'background' | 'extension' | 'lighting';

/** These requests need new scene content, even when they also name a colour or an aspect ratio. */
export function imageEngineFallbackKind(words: string): ImageEngineFallbackKind | null {
  if (/\b(?:outpaint|uncrop)\b|\b(?:extend|expand|widen)\s+(?:(?:the|this|my)\s+)?(?:photo|image|picture|canvas|frame|background|sky|scene|edges?|sides?|left|right|top|bottom|to\s+(?:a\s+)?square)\b/iu.test(words)) return 'extension';
  if (/\b(?:replace|change|swap|switch)\b.*\b(?:background|backdrop|sky)\b/iu.test(words)) return 'background';
  if (/\b(?:relight|relighting)\b|\b(?:cast|realistic)\s+shadow\b|\b(?:morning|directional)\s+light\b|\blight\s+from\s+(?:the\s+)?(?:left|right)\b/iu.test(words)) return 'lighting';
  return null;
}
