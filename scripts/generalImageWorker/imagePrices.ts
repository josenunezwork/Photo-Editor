import { isRecord } from '@/lib/guards';
import { PICTURE_PRICE } from '@/lib/automation/askChain/picturePrice';
import type { GeneralImageImageUsage } from '@/lib/automation/generalImage/types';
/**
 * Standard USD prices reviewed 2026-11-16 (GPT Image 2.6 on 2026-11-17). Dollars per million tokens equal micro-dollars per token.
 * https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst
 * https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst
 * https://developers.openai.com/api/docs/pricing
 * https://developers.openai.com/api/docs/guides/image-generation#calculating-costs
 * https://aistudio.google.com/docs/pricing#gemini-nano-banana-3 (read 2026-12-08)
 * https://aistudio.google.com/docs/pricing#gemini-nano-banana-2.1
 * https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite-image
 * Pre-checks assume no cache or batch discount. Unknown model identities fail closed.
 */
export const IMAGE_PRICE_REVIEW_DATE = '2026-11-16';
export const GEMINI_IMAGE_MAX_OUTPUT_TOKENS = 4096;
const GEMINI_IMAGE_MAX_SETTLED_THOUGHT_TOKENS = 32_768;
const GEMINI_NANO_BANANA_3_OUTPUT_TOKEN_LIMIT = 65_536;
export const IMAGE_PRICES = Object.freeze({
  'gpt-image-2.5-sunburst': Object.freeze({ input: 8, textInput: 5, cachedTextInput: 5, cachedImageInput: 8, imageOutput: 30, partialTokens: 100, qualityEdges: Object.freeze({ low: 16, medium: 24, high: 48, xhigh: 64, max: 96 }),
    source: 'https://developers.openai.com/api/docs/guides/image-generation#calculating-costs',
    cachedSource: 'https://developers.openai.com/api/docs/guides/image-generation#cached-input-pricing',
    inputSource: 'https://developers.openai.com/api/docs/guides/images-vision#gpt-image-model-inputs',
    reviewedAt: IMAGE_PRICE_REVIEW_DATE,
    inputTokenFormula: null,
  }),
  'gpt-image-2.6-sunburst': Object.freeze({ input: 8, textInput: 5, cachedTextInput: 5, cachedImageInput: 8, imageOutput: 30, partialTokens: 100, qualityEdges: Object.freeze({ low: 16, medium: 24, high: 48, xhigh: 64, max: 96 }),
    qualityOutputScale: Object.freeze({ low: 4.2, medium: 3.3, high: 1, xhigh: 1, max: 1 }),
    source: 'https://developers.openai.com/api/docs/guides/image-generation#calculating-costs',
    cachedSource: 'https://developers.openai.com/api/docs/guides/image-generation#cached-input-pricing',
    inputSource: 'https://developers.openai.com/api/docs/guides/images-vision#gpt-image-model-inputs',
    reviewedAt: '2026-11-17',
    inputTokenFormula: null,
  }),
  // Standard tier: $1.50 input, $7.50 text and thinking output, $30 image output per million tokens; one image is 1,120
  // tokens ($0.0336) at 1K and 1,680 ($0.0504) at 2K (4K $0.113 and 8K $0.3402 are not requested here). inputTokenLimit
  // 131,072 and outputTokenLimit 65,536 per GET v1beta/models/gemini-nano-banana-3, read 2026-12-08. The model rejects
  // max_output_tokens ("not supported for this model", live 2026-12-08), so the request cannot cap its output: the
  // pre-check keeps the same output and thinking allowance as 2.1, and settlement accepts reported usage up to the model's
  // own output limit, so a reply larger than the allowance is charged at its real cost (an overage) rather than hidden.
  'gemini-nano-banana-3': Object.freeze({ ...PICTURE_PRICE, imageOutput: 30, maxInput: 131_072, maxThought: GEMINI_IMAGE_MAX_SETTLED_THOUGHT_TOKENS,
    maxSettledOutput: GEMINI_NANO_BANANA_3_OUTPUT_TOKEN_LIMIT, maxSettledThought: GEMINI_NANO_BANANA_3_OUTPUT_TOKEN_LIMIT,
    // Measured live allowances (>3x observed max: minimal 327-1,174, medium 669-1,639 thought tokens).
    // Non-image output was 0 on live calls; 1,536 extra output tokens are budgeted above the image price.
    regionalOutputAllowance: 1536, regionalThought: Object.freeze({ minimal: 4096, medium: 6144 }),
    source: 'https://aistudio.google.com/docs/pricing#gemini-nano-banana-3', reviewedAt: '2026-12-08' }),
  'gemini-nano-banana-2.1': Object.freeze({ input: 1.5, textOutput: 7.5, imageOutput: 30, maxInput: 65_536, maxThought: GEMINI_IMAGE_MAX_SETTLED_THOUGHT_TOKENS, image1K: 33_600, image2K: 50_400,
    maxSettledOutput: GEMINI_IMAGE_MAX_OUTPUT_TOKENS, maxSettledThought: GEMINI_IMAGE_MAX_SETTLED_THOUGHT_TOKENS,
    regionalOutputAllowance: 3072, regionalThought: Object.freeze({ minimal: 0, medium: 1536 }) }),
  'gemini-3.1-flash-lite-image': Object.freeze({ input: 0.25, textOutput: 1.5, imageOutput: 30, maxInput: 65_536, maxThought: 65_536, image1K: 33_600, image2K: null,
    maxSettledOutput: GEMINI_IMAGE_MAX_OUTPUT_TOKENS, maxSettledThought: GEMINI_IMAGE_MAX_SETTLED_THOUGHT_TOKENS,
    regionalOutputAllowance: 3072, regionalThought: Object.freeze({ minimal: 0, medium: 1536 }) }),
});
export type ImageQuality = keyof typeof IMAGE_PRICES['gpt-image-2.5-sunburst']['qualityEdges'] | 'auto';
export type OpenAIImageModel = 'gpt-image-2.5-sunburst' | 'gpt-image-2.6-sunburst';
// Keep the current default first; older model IDs must stay priced so saved configurations still run.
export const OPENAI_IMAGE_MODELS: readonly OpenAIImageModel[] = Object.freeze(['gpt-image-2.6-sunburst', 'gpt-image-2.5-sunburst']);
export type GeminiPricedImageModel = 'gemini-nano-banana-3' | 'gemini-nano-banana-2.1' | 'gemini-3.1-flash-lite-image';
// Keep the current default first; 2.1 must stay priced so saved configurations still run.
export const GEMINI_IMAGE_MODELS: readonly GeminiPricedImageModel[] = Object.freeze(['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image']);
function geminiImageModel(model: string): GeminiPricedImageModel | null { return (GEMINI_IMAGE_MODELS as readonly string[]).includes(model) ? model as GeminiPricedImageModel : null; }
function openAIImageModel(model: string): OpenAIImageModel | null { return (OPENAI_IMAGE_MODELS as readonly string[]).includes(model) ? model as OpenAIImageModel : null; }
function outputScale(model: OpenAIImageModel, quality: Exclude<ImageQuality, 'auto'>): number {
  const price = IMAGE_PRICES[model];
  return 'qualityOutputScale' in price ? price.qualityOutputScale[quality] : 1;
}

export function openAIImageInputTokenBound(request: Readonly<{ model: string; images: readonly Readonly<{ width: number; height: number }>[]; prompt: string }>): number | null {
  if (openAIImageModel(request.model) === null || request.images.some(image => ![image.width, image.height].every(n => Number.isSafeInteger(n) && n > 0))) return null;
  const tokens = request.images.reduce((sum, image) => sum + 2 * (65 + 129 * Math.ceil(image.width / 512) * Math.ceil(image.height / 512)), 0);
  return Number.isSafeInteger(tokens) ? tokens : null;
}

export function openAIImageTextTokenEstimate(prompt: string): number { return new TextEncoder().encode(prompt).length + 256; }

export function openAIImageUsage(value: unknown, request?: Readonly<{ width: number; height: number; count: number; partialImages: number; model?: string }>): GeneralImageImageUsage | null {
  if (!isRecord(value) || !isRecord(value.input_tokens_details)) return null;
  const details = value.input_tokens_details;
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (![value.input_tokens, value.output_tokens, details.text_tokens, details.image_tokens].every(valid)
    || value.input_tokens !== Number(details.text_tokens) + Number(details.image_tokens)
    || value.total_tokens !== undefined && value.total_tokens !== Number(value.input_tokens) + Number(value.output_tokens)) return null;
  const cached = details.cached_tokens_details;
  if (cached !== undefined && !isRecord(cached)) return null;
  const cachedText = isRecord(cached) ? cached.text_tokens : 0, cachedImage = isRecord(cached) ? cached.image_tokens : 0;
  if (!valid(cachedText) || !valid(cachedImage) || cachedText > Number(details.text_tokens) || cachedImage > Number(details.image_tokens)
    || details.cached_tokens !== undefined && (!valid(details.cached_tokens) || details.cached_tokens > Number(value.input_tokens) || cached !== undefined && details.cached_tokens !== cachedText + cachedImage)) return null;
  let imageOutputTokens = Number(value.output_tokens);
  if (request) {
    // An unknown model takes the lower 2.5 floor, so the floor never rejects real usage it cannot judge.
    const model = openAIImageModel(request.model ?? 'gpt-image-2.5-sunburst') ?? 'gpt-image-2.5-sunburst';
    const minimum = Math.floor(openAIImageOutputTokens(model, request.width, request.height, 'low')) * request.count;
    if (Number(details.image_tokens) < 1 || imageOutputTokens < minimum) return null;
    const partialTokens = request.partialImages * IMAGE_PRICES[model].partialTokens * request.count;
    const output = value.output_tokens_details;
    const included = isRecord(output) && valid(output.image_tokens) && valid(output.partial_image_tokens)
      && output.image_tokens >= minimum && output.partial_image_tokens >= partialTokens
      && output.image_tokens + output.partial_image_tokens === imageOutputTokens;
    if (!included) imageOutputTokens += partialTokens;
    if (!Number.isSafeInteger(imageOutputTokens)) return null;
  }
  return { textInputTokens: Number(details.text_tokens), imageInputTokens: Number(details.image_tokens), cachedTextInputTokens: cachedText, cachedImageInputTokens: cachedImage, imageOutputTokens };

}

export function openAIImageActualCost(model: string, usage: GeneralImageImageUsage): number | null {
  const known = openAIImageModel(model);
  if (known === null) return null;
  const p = IMAGE_PRICES[known];
  const cost = Math.ceil((usage.textInputTokens - usage.cachedTextInputTokens) * p.textInput
    + (usage.imageInputTokens - usage.cachedImageInputTokens) * p.input
    + usage.cachedTextInputTokens * p.cachedTextInput + usage.cachedImageInputTokens * p.cachedImageInput
    + usage.imageOutputTokens * p.imageOutput);
  return Number.isSafeInteger(cost) && cost >= 0 ? cost : null;
}

export function openAIImagePricingBasis(model: string): string | null {
  const known = openAIImageModel(model);
  if (known === null) return null;
  const price = IMAGE_PRICES[known];
  return `OpenAI Images v1 ${known} Standard USD per million tokens: $${price.textInput} text input, $${price.input} image input, $${price.imageOutput} image output`;
}

function openAIImageOutputTokens(model: OpenAIImageModel, width: number, height: number, quality: Exclude<ImageQuality, 'auto'>): number {
  const edge = IMAGE_PRICES[model].qualityEdges[quality];
  const short = Math.ceil(edge * Math.min(width, height) / Math.max(width, height));
  return Math.ceil(edge * short * (2_000_000 + width * height) / 4_000_000) * outputScale(model, quality);
}

export function openAIImageCostBound(request: Readonly<{ model: string; width: number; height: number; quality: ImageQuality; count: number; inputTokens: number; textInputTokens?: number; partialImages: number }>): number | null {
  const model = openAIImageModel(request.model);
  if (model === null || ![request.width, request.height, request.count].every(n => Number.isSafeInteger(n) && n > 0)
    || ![request.inputTokens, request.textInputTokens ?? 0, request.partialImages].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  const price = IMAGE_PRICES[model];
  const quality = request.quality === 'auto' ? 'max' : request.quality;
  if (price.qualityEdges[quality] === undefined) return null;
  const outputTokens = request.quality === 'auto'
    ? Math.max(...(Object.keys(price.qualityEdges) as Exclude<ImageQuality, 'auto'>[]).map(level => openAIImageOutputTokens(model, request.width, request.height, level)))
    : openAIImageOutputTokens(model, request.width, request.height, quality);
  const bound = Math.ceil(request.count * (request.inputTokens * price.input + (request.textInputTokens ?? 0) * price.textInput + (Math.ceil(outputTokens) + request.partialImages * price.partialTokens) * price.imageOutput));
  return Number.isSafeInteger(bound) ? bound : null;
}

export function geminiImagePublishedPrice(model: string, size: '1K' | '2K'): number | null {
  const known = geminiImageModel(model);
  if (known === null) return null;
  return size === '1K' ? IMAGE_PRICES[known].image1K : IMAGE_PRICES[known].image2K;
}

export function geminiImageCostBound(model: string, size: '1K' | '2K'): number | null {
  const known = geminiImageModel(model);
  if (known === null) return null;
  const price = IMAGE_PRICES[known], imageCost = size === '1K' ? price.image1K : price.image2K;
  if (imageCost === null) return null;
  return Math.ceil(price.maxInput * 2 * price.input + GEMINI_IMAGE_MAX_OUTPUT_TOKENS * price.imageOutput + price.maxThought * price.textOutput + imageCost);
}

export type GeminiThinkingLevel = 'minimal' | 'medium';
export const GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS = 3072;
export const GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE = 1536;
export const GEMINI_SAME_PHOTO_REFERENCE_IMAGE_TOKENS = 258;

export function geminiRegionalLowCostBound(
  model: string,
  width: number,
  height: number,
  textBytes: number,
  thinkingLevel: GeminiThinkingLevel = 'medium',
  samePhotoReferenceCount = 0,
): number | null {
  return geminiRegionalCostBound(model, '1K', width, height, textBytes, thinkingLevel, samePhotoReferenceCount);
}

export function geminiRegional2KCostBound(
  model: string,
  width: number,
  height: number,
  textBytes: number,
  thinkingLevel: GeminiThinkingLevel = 'medium',
  samePhotoReferenceCount = 0,
): number | null {
  return geminiRegionalCostBound(model, '2K', width, height, textBytes, thinkingLevel, samePhotoReferenceCount);
}

function geminiRegionalCostBound(
  model: string,
  size: '1K' | '2K',
  width: number,
  height: number,
  textBytes: number,
  thinkingLevel: GeminiThinkingLevel,
  samePhotoReferenceCount: number,
): number | null {
  const imageCost = geminiImagePublishedPrice(model, size);
  if (imageCost === null || ![width, height, textBytes, samePhotoReferenceCount].every(Number.isSafeInteger)
    || width < 1 || height < 1 || textBytes < 0
    || samePhotoReferenceCount < 0 || samePhotoReferenceCount > 1
    || (thinkingLevel !== 'minimal' && thinkingLevel !== 'medium')) return null;
  const known = geminiImageModel(model);
  if (known === null) return null;
  const price = IMAGE_PRICES[known];
  const imageTokens = 2 * Math.ceil(width / 768) * Math.ceil(height / 768) * 258
    + samePhotoReferenceCount * GEMINI_SAME_PHOTO_REFERENCE_IMAGE_TOKENS;
  const inputTokens = 2 * (imageTokens + textBytes + 512);
  const thoughtTokens = price.regionalThought[thinkingLevel];
  const bound = Math.ceil(
    inputTokens * price.input
    + price.regionalOutputAllowance * price.imageOutput
    + thoughtTokens * price.textOutput
    + imageCost,
  );
  return Number.isSafeInteger(bound) ? bound : null;
}

/**
 * The most a direct picture can cost: its 2K picture and its words on `width` x `height`, both counted twice, one 2K
 * picture, and the model's whole output limit at the price of thoughts, because Nano Banana 3 takes no limit for its
 * answer. Null for a model whose answer has another limit.
 */
export function geminiDirectPictureCostBound(model: string, width: number, height: number, textBytes: number): number | null {
  if (model !== 'gemini-nano-banana-3' || ![width, height, textBytes].every(Number.isSafeInteger) || width < 1 || height < 1 || textBytes < 0) return null;
  const price = IMAGE_PRICES[model];
  const inputTokens = 2 * (Math.ceil(width / 768) * Math.ceil(height / 768) * 258 + textBytes + 512);
  return Math.ceil(inputTokens * price.input + price.image2K + price.maxSettledThought * price.textOutput);
}

function tokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function geminiOptionalTokenBreakdown(breakdown: unknown, total: number): { image: number; text: number } | null {
  if (!Array.isArray(breakdown)) return null;
  const counts = new Map<string, number>();
  for (const entry of breakdown) {
    if (!isRecord(entry) || (entry.modality !== 'text' && entry.modality !== 'image')
      || counts.has(entry.modality) || !tokenCount(entry.tokens) || entry.tokens > total) return null;
    counts.set(entry.modality, entry.tokens);
  }
  const image = counts.get('image') ?? 0;
  const text = counts.get('text') ?? 0;
  return image <= total - text ? { image, text } : null;
}

function geminiTokenBreakdown(breakdown: unknown, total: number): { image: number; text: number } | null {
  const parsed = geminiOptionalTokenBreakdown(breakdown, total);
  return parsed && parsed.image > 0 ? parsed : null;
}

/**
 * Prices one Interactions HTTP 200 reply that produced no image from its reported usage at standard, uncached rates.
 * Classified text output is billed at the text rate; unclassified output is billed at the image rate so unknown tokens
 * are never under-counted. Missing, zero-input, tool-using, over-limit or malformed usage returns null (fail closed).
 */
export function geminiNoImageActualCost(model: string, value: unknown): { chargedMicros: number; usage: GeneralImageImageUsage } | null {
  const known = geminiImageModel(model);
  if (known === null) return null;
  if (!isRecord(value)) return null;
  const {
    total_input_tokens: input,
    total_output_tokens: output,
    total_thought_tokens: thought = 0,
    total_tokens: total,
    total_tool_use_tokens: tool = 0,
    total_cached_tokens: cached = 0,
    initial_input_tokens: initial,
  } = value;
  if (
    !tokenCount(input) || !tokenCount(output) || !tokenCount(thought) || !tokenCount(cached) || cached > input
    || (initial !== undefined && !tokenCount(initial)) || tool !== 0
  ) return null;
  const price = IMAGE_PRICES[known];
  const billedInput = Math.max(input, initial ?? input);
  if (billedInput < 1 || billedInput > price.maxInput || output > price.maxSettledOutput || thought > price.maxSettledThought) return null;
  if (total !== undefined && (!tokenCount(total) || total !== input + output + thought)) return null;
  const inputBreakdown = value.input_tokens_by_modality === undefined
    ? null
    : geminiOptionalTokenBreakdown(value.input_tokens_by_modality, input);
  if (value.input_tokens_by_modality !== undefined && !inputBreakdown) return null;
  const outputBreakdown = value.output_tokens_by_modality === undefined
    ? null
    : geminiOptionalTokenBreakdown(value.output_tokens_by_modality, output);
  if (value.output_tokens_by_modality !== undefined && !outputBreakdown) return null;
  const textOutput = outputBreakdown?.text ?? 0;
  // Only classified text output gets the lower rate because unclassified output might be image tokens.
  const chargedMicros = Math.ceil(
    billedInput * price.input
    + (output - textOutput) * price.imageOutput
    + (textOutput + thought) * price.textOutput,
  );
  if (!Number.isSafeInteger(chargedMicros) || chargedMicros < 0) return null;
  const imageInputTokens = inputBreakdown?.image ?? 0;
  return {
    chargedMicros,
    usage: {
      textInputTokens: input - imageInputTokens,
      imageInputTokens,
      cachedTextInputTokens: 0,
      cachedImageInputTokens: 0,
      imageOutputTokens: outputBreakdown?.image ?? 0,
    },
  };
}

export function geminiImageActualCost(model: string, value: unknown, size: '1K' | '2K'): { chargedMicros: number; usage: GeneralImageImageUsage } | null {
  const known = geminiImageModel(model);
  if (known === null) return null;
  if (!isRecord(value)) return null;
  const { total_input_tokens: input, total_output_tokens: output, total_thought_tokens: thought = 0,
    total_tokens: total, total_tool_use_tokens: tool = 0, total_cached_tokens: cached = 0, initial_input_tokens: initial } = value;
  if (!tokenCount(input) || !tokenCount(output) || !tokenCount(thought) || !tokenCount(cached) || cached > input
    || (initial !== undefined && !tokenCount(initial)) || tool !== 0) return null;
  const price = IMAGE_PRICES[known];
  const billedInput = Math.max(input, initial ?? input);
  if (billedInput > price.maxInput || output > price.maxSettledOutput || thought > price.maxSettledThought) return null;
  if (total !== undefined && (!tokenCount(total) || total !== input + output + thought)) return null;
  const inputBreakdown = geminiTokenBreakdown(value.input_tokens_by_modality, input);
  const outputBreakdown = geminiTokenBreakdown(value.output_tokens_by_modality, output);
  const imageCost = size === '1K' ? price.image1K : price.image2K;
  if (!inputBreakdown || !outputBreakdown || imageCost === null || outputBreakdown.image < imageCost / price.imageOutput) return null;
  // Only classified text output gets the lower rate because unclassified output might be image tokens.
  const chargedMicros = Math.ceil(billedInput * price.input + (output - outputBreakdown.text) * price.imageOutput
    + (outputBreakdown.text + thought) * price.textOutput);
  return { chargedMicros, usage: { textInputTokens: input - inputBreakdown.image, imageInputTokens: inputBreakdown.image,
    cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: outputBreakdown.image } };
}

/**
 * Prices a reply whose usage totals parse but whose modality breakdown does not: all input at the input rate, all output
 * at the image rate and thought at the thinking rate. Callers settle at the larger of this and the quote, as actual, so
 * malformed usage is never under-recorded and an overage still blocks. Returns null when no totals parse at all.
 */
export function geminiTotalsOnlyCost(model: string, value: unknown): { chargedMicros: number; usage: GeneralImageImageUsage } | null {
  const known = geminiImageModel(model);
  if (known === null || !isRecord(value)) return null;
  const { total_input_tokens: input, total_output_tokens: output, total_thought_tokens: thought = 0, initial_input_tokens: initial } = value;
  if (!tokenCount(input) || !tokenCount(output) || !tokenCount(thought) || (initial !== undefined && !tokenCount(initial))) return null;
  const price = IMAGE_PRICES[known];
  const billedInput = Math.max(input, initial ?? input);
  const chargedMicros = Math.ceil(billedInput * price.input + output * price.imageOutput + thought * price.textOutput);
  if (!Number.isSafeInteger(chargedMicros)) return null;
  return { chargedMicros, usage: { textInputTokens: billedInput, imageInputTokens: 0, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: output } };
}
