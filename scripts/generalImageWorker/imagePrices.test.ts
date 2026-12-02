import { expect, it } from 'vitest';
import { openAIImageUsage, openAIImageActualCost, geminiImageActualCost, geminiImageCostBound, geminiRegional2KCostBound, geminiRegionalLowCostBound, openAIImageCostBound, openAIImageInputTokenBound, IMAGE_PRICES } from './imagePrices';

const square = { model: 'gpt-image-2.5-sunburst', width: 1024, height: 1024, quality: 'auto' as const, count: 1, inputTokens: 1000, partialImages: 0 };
it('uses a documented 100 percent margin for the image-input pre-check, never as an exact formula', () => {
  expect(IMAGE_PRICES['gpt-image-2.5-sunburst'].inputTokenFormula).toBeNull();
  expect(openAIImageInputTokenBound({ model: square.model, images: [{width: 1024, height: 1024}], prompt: '' })).toBe(1162);
  expect(openAIImageInputTokenBound({ model: square.model, images: [{width: 1024, height: 1024}, {width: 1024, height: 1024}], prompt: '' })).toBe(2324);
  expect(openAIImageInputTokenBound({ model: 'unreviewed', images: [], prompt: '' })).toBeNull();
});
it('bounds auto quality at max, counts every image, input and partial output token', () => {
  expect(openAIImageCostBound(square)).toBe(218720);
  expect(openAIImageCostBound({ ...square, quality: 'low' })).toBe(13880);
  expect(openAIImageCostBound({ ...square, partialImages: 2 })).toBe(224720);
  expect(openAIImageCostBound({ ...square, count: 3 })).toBe(656160);
  expect(openAIImageCostBound({ ...square, width: 3840, height: 2160 })!).toBeGreaterThan(openAIImageCostBound(square)!);
});
it('refuses unreviewed image model identities and malformed counts', () => {
  expect(openAIImageCostBound({ ...square, model: 'unreviewed' })).toBeNull();
  expect(openAIImageCostBound({ ...square, inputTokens: -1 })).toBeNull();
  expect(geminiImageCostBound('unreviewed', '1K')).toBeNull();
});
it('reserves computed Gemini input, output, thinking and per-image bounds', () => {
  expect(geminiImageCostBound('gemini-nano-banana-2.1', '1K')).toBe(795456);
  expect(geminiImageCostBound('gemini-nano-banana-2.1', '2K')).toBe(812256);
  expect(geminiImageCostBound('gemini-3.1-flash-lite-image', '1K')).toBe(287552);
  expect(geminiImageCostBound('gemini-3.1-flash-lite-image', '2K')).toBeNull();
});

const geminiModel = 'gemini-nano-banana-2.1';

it('prices both crop tiers at the bounded output limit, including the selected carrier size and optional <=256px same-photo reference', () => {
  // Two admitted carriers and the byte size implied by the saved pilot’s 103,968 µ$ quote.
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400)).toBe(103_968);
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 1)).toBe(103_968 + 2 * 258 * 1.5);
  expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400)).toBe(133_152);
  expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400, 1)).toBe(133_152 + 2 * 258 * 1.5);
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 2)).toBeNull();
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, -1)).toBeNull();
  expect(geminiRegional2KCostBound('gemini-3.1-flash-lite-image', 2528, 1696, 400)).toBeNull();
  expect(geminiRegional2KCostBound('unreviewed', 2528, 1696, 400)).toBeNull();
  expect(geminiRegionalLowCostBound(geminiModel, 0, 928, 400)).toBeNull();
});
const interactionsUsage = {
  total_input_tokens: 2577, initial_input_tokens: 2715, total_output_tokens: 1393, total_thought_tokens: 10,
  total_tokens: 3980, total_cached_tokens: 200,
  input_tokens_by_modality: [{ modality: 'image', tokens: 2300 }, { modality: 'text', tokens: 277 }],
  output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 3 }],
};
it.each([
  [geminiModel, 45_870],
  ['gemini-3.1-flash-lite-image', 42_399],
])('prices unclassified output at the image rate and text output and thought at the text rate for %s', (model, chargedMicros) => {
  expect(geminiImageActualCost(model, interactionsUsage, '1K')).toEqual({ chargedMicros, usage: {
    textInputTokens: 277, imageInputTokens: 2300, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120,
  } });
});
it.each([
  [undefined, 37_563], [2500, 37_563], [2715, 37_770],
])('bills the larger input count once with initial_input_tokens=%s', (initial_input_tokens, chargedMicros) => {
  const usage = { ...interactionsUsage, initial_input_tokens, total_output_tokens: 1123, total_tokens: 3710 };
  expect(geminiImageActualCost(geminiModel, usage, '1K')?.chargedMicros).toBe(chargedMicros);
});
it.each([
  ['1K', 1119, false], ['1K', 1120, true], ['2K', 1679, false], ['2K', 1680, true],
] as const)('requires a complete %s image even when the output total covers it (%i image tokens)', (size, tokens, accepted) => {
  const usage = { ...interactionsUsage, total_output_tokens: 1800, total_tokens: 4387, output_tokens_by_modality: [{ modality: 'image', tokens }] };
  expect(geminiImageActualCost(geminiModel, usage, size) !== null).toBe(accepted);
});
it.each([
  { total_input_tokens: '2577' }, { initial_input_tokens: -1 }, { total_output_tokens: 1393.5 },
  { total_thought_tokens: null }, { total_tokens: 3981 }, { total_cached_tokens: 2578 }, { total_tool_use_tokens: 1 },
  { input_tokens_by_modality: [{ modality: 'text', tokens: 2577 }] }, { output_tokens_by_modality: undefined },
  { output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'image', tokens: 1 }] },
  { output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 274 }] },
  { output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'audio', tokens: 1 }] },
])('refuses incomplete or contradictory Interactions usage (%j)', overrides => {
  expect(geminiImageActualCost(geminiModel, { ...interactionsUsage, ...overrides }, '1K')).toBeNull();
});
it.each([
  { total_input_tokens: 131_073 }, { initial_input_tokens: 131_073 },
  { total_output_tokens: 4097 }, { total_thought_tokens: 32_769 },
])('keeps the bound for a reported Gemini overage (%j)', overrides => {
  expect(geminiImageActualCost(geminiModel, { ...interactionsUsage, total_tokens: undefined, ...overrides }, '1K')).toBeNull();
});
it('keeps the Lite bound above its input limit or the Gemini settlement thought limit', () => {
  const lite = 'gemini-3.1-flash-lite-image';
  expect(geminiImageActualCost(lite, { ...interactionsUsage, initial_input_tokens: 65_537 }, '1K')).toBeNull();
  expect(geminiImageActualCost(lite, { ...interactionsUsage, total_thought_tokens: 32_769, total_tokens: undefined }, '1K')).toBeNull();
});
it('accepts usage at the admitted maxima and rejects unknown models and unsupported sizes', () => {
  const usage = { ...interactionsUsage, total_input_tokens: 131_072, initial_input_tokens: 131_072, total_output_tokens: 4096,
    total_thought_tokens: 32_768, total_tokens: 167_936 };
  expect(geminiImageActualCost(geminiModel, usage, '1K')?.chargedMicros).toBe(565_181);
  expect(geminiImageActualCost('unreviewed', interactionsUsage, '1K')).toBeNull();
  expect(geminiImageActualCost('gemini-3.1-flash-lite-image', interactionsUsage, '2K')).toBeNull();
});

it.each([
 [{textInputTokens:1,imageInputTokens:0,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:0},5],
 [{textInputTokens:0,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:0},8],
 [{textInputTokens:4,imageInputTokens:0,cachedTextInputTokens:4,cachedImageInputTokens:0,imageOutputTokens:0},20],
 [{textInputTokens:0,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:1,imageOutputTokens:0},8],
 [{textInputTokens:0,imageInputTokens:0,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1},30],
])('prices token classes independently at published standard rates', (usage,expected)=>{
 expect(openAIImageActualCost(square.model,usage)).toBe(expected);
});

const reported = { input_tokens: 1500, output_tokens: 1000, input_tokens_details: { text_tokens: 500, image_tokens: 1000, cached_tokens: 300 } };
const context = { width: 1024, height: 1024, count: 1, partialImages: 0 };
it('accepts an unsplit cache count at full input rates and rejects contradictory cache counts', () => {
 const usage = openAIImageUsage(reported, context)!;
 expect(usage).toMatchObject({cachedTextInputTokens:0,cachedImageInputTokens:0});
 expect(openAIImageActualCost(square.model, usage)).toBe(40500);
 expect(openAIImageUsage({...reported,input_tokens_details:{...reported.input_tokens_details,cached_tokens:1501}},context)).toBeNull();
 expect(IMAGE_PRICES[square.model as keyof typeof IMAGE_PRICES]).toBeDefined();
 expect(IMAGE_PRICES['gpt-image-2.5-sunburst'].cachedSource).toContain('#cached-input-pricing');
});
it.each([0, 1, 195])('retains the reservation below the low-quality output floor (%i tokens)', output_tokens => {
 expect(openAIImageUsage({...reported,output_tokens},context)).toBeNull();
});
it('requires image input usage and applies the output floor to every native image', () => {
 expect(openAIImageUsage({...reported,input_tokens:500,input_tokens_details:{text_tokens:500,image_tokens:0}},context)).toBeNull();
 expect(openAIImageUsage({...reported,output_tokens:500},{...context,count:3})).toBeNull();
});
it('adds the published partial token fee unless a consistent breakdown proves inclusion', () => {
 expect(openAIImageUsage(reported,{...context,partialImages:2})?.imageOutputTokens).toBe(1200);
 expect(openAIImageUsage({...reported,output_tokens:1200,output_tokens_details:{image_tokens:1000,partial_image_tokens:200}},{...context,partialImages:2})?.imageOutputTokens).toBe(1200);
 expect(openAIImageUsage({...reported,output_tokens_details:{image_tokens:999,partial_image_tokens:200}},{...context,partialImages:2})?.imageOutputTokens).toBe(1200);
});
it('prices GPT Image 2.6 at 2.5 rates with the calculator scale at low and medium quality', () => {
  const next = { ...square, model: 'gpt-image-2.6-sunburst' };
  // Auto still reserves max quality, which 2.6 does not scale.
  expect(openAIImageCostBound(next)).toBe(openAIImageCostBound(square));
  const low = (model: string) => openAIImageCostBound({ ...square, model, quality: 'low', inputTokens: 0 });
  const medium = (model: string) => openAIImageCostBound({ ...square, model, quality: 'medium', inputTokens: 0 });
  // 1024x1024: 196 low and 439 medium output tokens on 2.5; the calculator gives 823 and 1449 on 2.6.
  expect(low('gpt-image-2.5-sunburst')).toBe(196 * 30);
  expect(low('gpt-image-2.6-sunburst')).toBe(824 * 30);
  expect(medium('gpt-image-2.6-sunburst')).toBe(1449 * 30);
  expect(openAIImageInputTokenBound({ model: next.model, images: [{ width: 1024, height: 1024 }], prompt: '' })).toBe(1162);
  const usage = { textInputTokens: 10, imageInputTokens: 100, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1000 };
  expect(openAIImageActualCost('gpt-image-2.6-sunburst', usage)).toBe(openAIImageActualCost('gpt-image-2.5-sunburst', usage));
  // The 2.6 floor is the scaled low output, so usage below it is not trusted.
  const reported = (output: number) => ({ input_tokens: 110, output_tokens: output, input_tokens_details: { text_tokens: 10, image_tokens: 100 } });
  expect(openAIImageUsage(reported(500), { width: 1024, height: 1024, count: 1, partialImages: 0, model: 'gpt-image-2.5-sunburst' })).not.toBeNull();
  const usageContext = { width: 1024, height: 1024, count: 1, partialImages: 0, model: next.model };
  expect(openAIImageUsage(reported(500), usageContext)).toBeNull();
  expect(openAIImageUsage(reported(823), usageContext)?.imageOutputTokens).toBe(823);
});
