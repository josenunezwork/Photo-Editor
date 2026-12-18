import { imageEngineFallbackKind, type ImageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';

export { imageEngineFallbackKind, type ImageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';

export type ImageEngineFallbackSide = 'left' | 'right' | 'top' | 'bottom';

/**
 * What Ask offers on the device in place of an engine-only request. `words` are sent through Ask's own box, exactly
 * as if typed; `then` is a follow-up sent once that draft is on the photo.
 */
export type ImageEngineFallbackAlternative = Readonly<{ label: string; words: string; then?: string }>;

/** How the canvas grows for an extension request: to an aspect ratio, or by a quarter on one side or both. */
export type ImageEngineFallbackCanvas = Readonly<{ aspect: readonly [number, number] | null; side: ImageEngineFallbackSide | 'sides' | 'auto' }>;

export type ImageEngineFallbackPlan = Readonly<{
  kind: ImageEngineFallbackKind;
  sentence: string;
  alternatives: readonly ImageEngineFallbackAlternative[];
  canvas?: ImageEngineFallbackCanvas;
}>;

const sideWords: Readonly<Record<ImageEngineFallbackSide, string>> = { left: 'the left', right: 'the right', top: 'above', bottom: 'below' };

export const IMAGE_ENGINE_FALLBACK_COPY = Object.freeze({
  // These answer the request before any draft exists, and stay on it when none can be made, so they offer, never claim.
  background: (request: string) => `For “${request}”, a new scene needs the image engine. On this device I can put the subject on a plain white background.`,
  extension: (request: string, label = 'Extend to Square') => `For “${request}”, new photo content needs the image engine, and the engine keeps the photo’s size. On this device, ${label} enlarges the canvas and fills the new space from the photo’s own edges.`,
  lighting: (request: string, side: ImageEngineFallbackSide | null = null) => `For “${request}”, a new light source and cast shadows need the image engine. On this device I can make the light warmer and brighter${side ? ` from ${sideWords[side]}` : ''}.`,
  whiteBackground: 'White Background', blurBackground: 'Blur Background',
  whiteBackgroundWords: 'Make the background white', blurBackgroundWords: 'Blur the background',
  lightWords: 'Make it warmer and brighter',
  lightLabel: (side: ImageEngineFallbackSide | null) => side ? `Light from ${side === 'top' ? 'Above' : side === 'bottom' ? 'Below' : side === 'left' ? 'the Left' : 'the Right'}` : 'Warmer, Brighter Light',
  sideScope: (side: ImageEngineFallbackSide) => `Only the ${side} ${side === 'left' || side === 'right' ? 'side' : 'half'}`,
  extendLabel: (canvas: ImageEngineFallbackCanvas) => canvas.aspect
    ? canvas.aspect[0] === canvas.aspect[1] ? 'Extend to Square' : `Extend to ${canvas.aspect[0]}:${canvas.aspect[1]}`
    : canvas.side === 'left' ? 'Extend Left' : canvas.side === 'right' ? 'Extend Right' : canvas.side === 'top' ? 'Extend Up'
      : canvas.side === 'bottom' ? 'Extend Down' : canvas.side === 'sides' ? 'Extend Wider' : 'Extend to Square',
});

function readSide(words: string): ImageEngineFallbackSide | null {
  const match = /\b(left|right|top|bottom|above|below|sky)\b/iu.exec(words)?.[1]?.toLowerCase();
  if (!match) return null;
  return match === 'above' || match === 'sky' ? 'top' : match === 'below' ? 'bottom' : match as ImageEngineFallbackSide;
}

/** Reads the shape an extension asks for. Without a ratio or a side, a photo that is not square becomes square. */
export function readImageEngineFallbackCanvas(words: string): ImageEngineFallbackCanvas {
  const ratio = /\b(\d{1,2})\s*[:x×]\s*(\d{1,2})\b/iu.exec(words);
  const width = ratio ? Number(ratio[1]) : 0, height = ratio ? Number(ratio[2]) : 0;
  const aspect: readonly [number, number] | null = /\bsquare\b|\b1\s*:\s*1\b/iu.test(words) ? [1, 1]
    : width > 0 && height > 0 ? [width, height] : null;
  if (aspect) return Object.freeze({ aspect, side: 'auto' });
  const side = readSide(words);
  if (side) return Object.freeze({ aspect: null, side });
  return Object.freeze({ aspect: null, side: /\b(?:widen|wider|sides)\b/iu.test(words) ? 'sides' : 'auto' });
}

export function describeImageEngineFallbackPlan(words: string): ImageEngineFallbackPlan | null {
  const kind = imageEngineFallbackKind(words);
  if (!kind) return null;
  const request = words.trim();
  if (kind === 'background') {
    return Object.freeze({ kind, sentence: IMAGE_ENGINE_FALLBACK_COPY.background(request), alternatives: Object.freeze([
      Object.freeze({ label: IMAGE_ENGINE_FALLBACK_COPY.whiteBackground, words: IMAGE_ENGINE_FALLBACK_COPY.whiteBackgroundWords }),
      // A blur forgives a rough subject edge, so it is the second try when the plain background cannot be drafted.
      Object.freeze({ label: IMAGE_ENGINE_FALLBACK_COPY.blurBackground, words: IMAGE_ENGINE_FALLBACK_COPY.blurBackgroundWords }),
    ]) });
  }
  if (kind === 'lighting') {
    const sideLight = readSide(words);
    return Object.freeze({ kind, sentence: IMAGE_ENGINE_FALLBACK_COPY.lighting(request, sideLight), alternatives: Object.freeze([
      Object.freeze({ label: IMAGE_ENGINE_FALLBACK_COPY.lightLabel(sideLight), words: IMAGE_ENGINE_FALLBACK_COPY.lightWords,
        ...(sideLight ? { then: IMAGE_ENGINE_FALLBACK_COPY.sideScope(sideLight) } : {}) }),
    ]) });
  }
  const canvas = readImageEngineFallbackCanvas(words);
  const label = IMAGE_ENGINE_FALLBACK_COPY.extendLabel(canvas);
  return Object.freeze({ kind, canvas, sentence: IMAGE_ENGINE_FALLBACK_COPY.extension(request, label),
    alternatives: Object.freeze([Object.freeze({ label, words: request })]) });
}

export function describeImageEngineFallback(words: string): string | null {
  return describeImageEngineFallbackPlan(words)?.sentence ?? null;
}

/** Shown on the on-device stand-in while a connected engine works on the same request. */
export const IMAGE_ENGINE_QUICK_PREVIEW_LABEL = 'Quick preview — engine result on the way';

/**
 * The words of the on-device version a connected engine's request can show at once, or null. An extension is
 * never sent to the engine, so it has no stand-in.
 */
export function imageEngineQuickVersionWords(words: string): string | null {
  const plan = describeImageEngineFallbackPlan(words);
  return plan && plan.kind !== 'extension' ? plan.alternatives[0]?.words ?? null : null;
}
