import { arrowText } from '@/lib/shell/copyFormat';
import { imageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';

export { imageEngineFallbackKind, type ImageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';

export const IMAGE_ENGINE_FALLBACK_COPY = Object.freeze({
  background: (request: string) => `For “${request}”, replacing the scene needs the image engine. On this device, you can ask for a plain-colour background or a blurred background instead.`,
  extension: (request: string) => `For “${request}”, filling new photo content naturally needs the image engine. On this device, use ${arrowText('Image', 'Canvas Size')} to enlarge the canvas with a plain colour or transparency; set equal width and height for a square.`,
  lighting: (request: string) => `For “${request}”, creating directional light and realistic shadows needs the image engine. On this device, Ask can adjust the existing light’s brightness and warmth; it cannot create a new light source or cast shadow.`,
});

export function describeImageEngineFallback(words: string): string | null {
  const kind = imageEngineFallbackKind(words);
  return kind ? IMAGE_ENGINE_FALLBACK_COPY[kind](words.trim()) : null;
}
