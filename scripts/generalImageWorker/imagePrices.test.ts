import { expect, it } from 'vitest';
import { openAIImageActualCost, geminiImageCostBound, openAIImageCostBound, openAIImageInputTokenBound, IMAGE_PRICES } from './imagePrices';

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

it.each([
 [{textInputTokens:1,imageInputTokens:0,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:0},5],
 [{textInputTokens:0,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:0},8],
 [{textInputTokens:4,imageInputTokens:0,cachedTextInputTokens:4,cachedImageInputTokens:0,imageOutputTokens:0},5],
 [{textInputTokens:0,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:1,imageOutputTokens:0},2],
 [{textInputTokens:0,imageInputTokens:0,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1},30],
])('prices token classes independently at published standard rates', (usage,expected)=>{
 expect(openAIImageActualCost(square.model,usage)).toBe(expected);
});
