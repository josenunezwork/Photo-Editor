import { imageEngineFallbackKind, type ImageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';

export { imageEngineFallbackKind, type ImageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';

export type ImageEngineFallbackSide = 'left' | 'right' | 'top' | 'bottom';

/**
 * What Ask offers on the device in place of an engine-only request. Nothing is sent until the person picks it: `words`
 * then go through Ask's own box as a picked turn, and `then` is a follow-up steer on that same turn once its draft is
 * on the photo (it adds no row of its own).
 */
export type ImageEngineFallbackAlternative = Readonly<{ label: string; words: string; then?: string }>;

/** How the canvas grows for an extension request: to an aspect ratio, or by a quarter on one side or both. */
export type ImageEngineFallbackCanvas = Readonly<{ aspect: readonly [number, number] | null; side: ImageEngineFallbackSide | 'sides' | 'auto' }>;

export type ImageEngineFallbackPlan = Readonly<{
  kind: ImageEngineFallbackKind;
  /** What needs the engine, in one sentence. */
  need: string;
  /** What Ask can do here instead, in one sentence. */
  offers: string;
  /** `need` then `offers`: the whole answer. Neither part quotes the request; it is already on screen above. */
  sentence: string;
  alternatives: readonly ImageEngineFallbackAlternative[];
  canvas?: ImageEngineFallbackCanvas;
}>;

const sideWords: Readonly<Record<ImageEngineFallbackSide, string>> = { left: 'the left', right: 'the right', top: 'above', bottom: 'below' };

export const IMAGE_ENGINE_FALLBACK_COPY = Object.freeze({
  // These answer the request before any draft exists, and stay on it when none can be made, so they offer, never claim.
  backgroundNeed: 'A new scene needs the image engine.',
  backgroundOffers: 'Here I can do a plain white or a blurred background.',
  lightingNeed: 'New light and shadows need the image engine.',
  lightingOffers: (side: ImageEngineFallbackSide | null = null) => `Here I can warm and brighten it${side ? ` from ${sideWords[side]}` : ''}.`,
  extensionNeed: 'New photo content needs the image engine.',
  extensionOffers: 'Here I can extend the canvas from the photo’s edges.',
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

const fallbackPlan = (kind: ImageEngineFallbackKind, need: string, offers: string, alternatives: readonly ImageEngineFallbackAlternative[],
  canvas?: ImageEngineFallbackCanvas): ImageEngineFallbackPlan =>
  Object.freeze({ kind, need, offers, sentence: `${need} ${offers}`, alternatives: Object.freeze(alternatives.map(alternative => Object.freeze(alternative))),
    ...(canvas ? { canvas } : {}) });

export function describeImageEngineFallbackPlan(words: string): ImageEngineFallbackPlan | null {
  const kind = imageEngineFallbackKind(words);
  if (!kind) return null;
  const copy = IMAGE_ENGINE_FALLBACK_COPY;
  if (kind === 'background') {
    return fallbackPlan(kind, copy.backgroundNeed, copy.backgroundOffers, [
      { label: copy.whiteBackground, words: copy.whiteBackgroundWords },
      { label: copy.blurBackground, words: copy.blurBackgroundWords },
    ]);
  }
  if (kind === 'lighting') {
    const sideLight = readSide(words);
    return fallbackPlan(kind, copy.lightingNeed, copy.lightingOffers(sideLight), [{ label: copy.lightLabel(sideLight), words: copy.lightWords,
      ...(sideLight ? { then: copy.sideScope(sideLight) } : {}) }]);
  }
  const canvas = readImageEngineFallbackCanvas(words);
  return fallbackPlan(kind, copy.extensionNeed, copy.extensionOffers, [{ label: copy.extendLabel(canvas), words: words.trim() }], canvas);
}

export function describeImageEngineFallback(words: string): string | null {
  return describeImageEngineFallbackPlan(words)?.sentence ?? null;
}

/** Shown on the on-device stand-in while a connected engine works on the same request. */
export const IMAGE_ENGINE_QUICK_PREVIEW_LABEL = 'Quick preview · the engine’s result will replace it';

/**
 * The words of the on-device version a connected engine's request can show at once, or null. An extension is
 * never sent to the engine, so it has no stand-in.
 */
export function imageEngineQuickVersionWords(words: string): string | null {
  const plan = describeImageEngineFallbackPlan(words);
  return plan && plan.kind !== 'extension' ? plan.alternatives[0]?.words ?? null : null;
}
