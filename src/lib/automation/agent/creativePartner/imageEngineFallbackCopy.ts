import { arrowText } from '@/lib/shell/copyFormat';

export type ImageEngineFallbackKind = 'background' | 'extension' | 'lighting';

/** These requests need new scene content, even when they also name a colour or an aspect ratio. */
export function imageEngineFallbackKind(words: string): ImageEngineFallbackKind | null {
  if (/\b(?:outpaint|uncrop)\b|\b(?:extend|expand|widen)\s+(?:(?:the|this|my)\s+)?(?:photo|image|picture|canvas|frame|background|sky|scene|edges?|sides?|left|right|top|bottom|to\s+(?:a\s+)?square)\b/iu.test(words)) return 'extension';
  if (/\b(?:replace|change|swap|switch)\b.*\b(?:background|backdrop|sky)\b/iu.test(words)) return 'background';
  if (/\b(?:relight|relighting)\b|\b(?:cast|realistic)\s+shadow\b|\b(?:morning|directional)\s+light\b|\blight\s+from\s+(?:the\s+)?(?:left|right)\b/iu.test(words)) return 'lighting';
  return null;
}

export const IMAGE_ENGINE_FALLBACK_COPY = Object.freeze({
  background: (request: string) => `For “${request}”, replacing the scene needs the image engine. On this device, you can ask for a plain-colour background or a blurred background instead.`,
  extension: (request: string) => `For “${request}”, filling new photo content naturally needs the image engine. On this device, use ${arrowText('Image', 'Canvas Size')} to enlarge the canvas with a plain colour or transparency; set equal width and height for a square.`,
  lighting: (request: string) => `For “${request}”, creating directional light and realistic shadows needs the image engine. On this device, Ask can adjust the existing light’s brightness and warmth; it cannot create a new light source or cast shadow.`,
});

export function describeImageEngineFallback(words: string): string | null {
  const kind = imageEngineFallbackKind(words);
  return kind ? IMAGE_ENGINE_FALLBACK_COPY[kind](words.trim()) : null;
}
