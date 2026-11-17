/**
 * Standard USD prices reviewed 2026-11-16. Dollars per million tokens equal micro-dollars per token.
 * https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst
 * https://developers.openai.com/api/docs/guides/image-generation#calculating-costs
 * https://aistudio.google.com/docs/pricing#gemini-nano-banana-2.1
 * https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite-image
 * No cache or batch discount is assumed. Unknown model identities fail closed.
 */
export const IMAGE_PRICE_REVIEW_DATE = '2026-11-16';
export const IMAGE_PRICES = Object.freeze({
  'gpt-image-2.5-sunburst': Object.freeze({ input: 8, textInput: 5, imageOutput: 30, partialTokens: 100, qualityEdges: Object.freeze({ low: 16, medium: 24, high: 48, xhigh: 64, max: 96 }),
    source: 'https://developers.openai.com/api/docs/guides/image-generation#calculating-costs',
    inputSource: 'https://developers.openai.com/api/docs/guides/images-vision#gpt-image-model-inputs',
    reviewedAt: IMAGE_PRICE_REVIEW_DATE,
    // The vision guide excludes GPT Image edits; its legacy tile formula applies only to retired GPT Image 1.
    inputTokenFormula: null,
  }),
  'gemini-nano-banana-2.1': Object.freeze({ input: 1.5, textOutput: 7.5, imageOutput: 30, maxInput: 131_072, maxThought: 32_768, image1K: 33_600, image2K: 50_400 }),
  'gemini-3.1-flash-lite-image': Object.freeze({ input: 0.25, textOutput: 1.5, imageOutput: 30, maxInput: 65_536, maxThought: 65_536, image1K: 33_600, image2K: null }),
});
export type ImageQuality = keyof typeof IMAGE_PRICES['gpt-image-2.5-sunburst']['qualityEdges'] | 'auto';

/** No input estimate is a spending guarantee until the exact model has a documented formula. */
export function openAIImageInputTokenBound(request: Readonly<{ model: string; images: readonly Readonly<{ width: number; height: number }>[]; prompt: string }>): number | null {
  return request.model === 'gpt-image-2.5-sunburst' ? IMAGE_PRICES[request.model].inputTokenFormula : null;
}

/** The output calculator rounded upwards, plus a caller-supplied input bound; not admission without verified input pricing. */
export function openAIImageCostBound(request: Readonly<{ model: string; width: number; height: number; quality: ImageQuality; count: number; inputTokens: number; partialImages: number }>): number | null {
  if (request.model !== 'gpt-image-2.5-sunburst' || ![request.width, request.height, request.count].every(n => Number.isSafeInteger(n) && n > 0)
    || ![request.inputTokens, request.partialImages].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  const price = IMAGE_PRICES[request.model];
  const edge = price.qualityEdges[request.quality === 'auto' ? 'max' : request.quality];
  if (edge === undefined) return null;
  const short = Math.ceil(edge * Math.min(request.width, request.height) / Math.max(request.width, request.height));
  const outputTokens = Math.ceil(edge * short * (2_000_000 + request.width * request.height) / 4_000_000);
  // Charge the caller's combined input bound at the higher image rate to cover both modalities.
  // n images conservatively repeats the full input charge for each output; partials add their published token fee.
  const bound = Math.ceil(request.count * (request.inputTokens * Math.max(price.input, price.textInput) + (outputTokens + request.partialImages * price.partialTokens) * price.imageOutput));
  return Number.isSafeInteger(bound) ? bound : null;
}

/** Interactions can report initial input and thought tokens separately, so both are included at their maximum. */
export function geminiImageCostBound(model: string, size: '1K' | '2K'): number | null {
  if (model !== 'gemini-nano-banana-2.1' && model !== 'gemini-3.1-flash-lite-image') return null;
  const price = IMAGE_PRICES[model], imageCost = size === '1K' ? price.image1K : price.image2K;
  if (imageCost === null) return null;
  // The request caps output at 4096; charge it all at the image rate as well as a complete output image.
  return Math.ceil(price.maxInput * 2 * price.input + 4096 * price.imageOutput + price.maxThought * price.textOutput + imageCost);
}
