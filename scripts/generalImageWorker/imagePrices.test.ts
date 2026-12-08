import { expect, it } from 'vitest';
import {
  GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS,
  GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
  openAIImageUsage,
  openAIImageActualCost,
  geminiImageActualCost,
  geminiNoImageActualCost,
  geminiImageCostBound,
  geminiImagePublishedPrice,
  geminiTotalsOnlyCost,
  geminiRegional2KCostBound,
  geminiRegionalLowCostBound,
  openAIImageCostBound,
  openAIImageInputTokenBound,
  IMAGE_PRICES,
} from './imagePrices';
import { GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS } from './geminiImageService';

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
  // The live v1 catalog (2026-12-06) lists inputTokenLimit 65,536 for Nano Banana 2.1, not 131,072.
  expect(geminiImageCostBound('gemini-nano-banana-2.1', '1K')).toBe(598848);
  expect(geminiImageCostBound('gemini-nano-banana-2.1', '2K')).toBe(615648);
  expect(geminiImageCostBound('gemini-3.1-flash-lite-image', '1K')).toBe(287552);
  expect(geminiImageCostBound('gemini-3.1-flash-lite-image', '2K')).toBeNull();
});

const geminiModel = 'gemini-nano-banana-2.1';

it('prices Nano Banana 3 from its reviewed row and settles usage up to its own model limits', () => {
  // https://aistudio.google.com/docs/pricing#gemini-nano-banana-3 and GET v1beta/models/gemini-nano-banana-3, read 2026-12-08.
  expect(IMAGE_PRICES['gemini-nano-banana-3']).toMatchObject({ input: 1.5, textOutput: 7.5, imageOutput: 30, maxInput: 131_072, image1K: 33_600, image2K: 50_400,
    source: 'https://aistudio.google.com/docs/pricing#gemini-nano-banana-3', reviewedAt: '2026-12-08' });
  expect(geminiImagePublishedPrice('gemini-nano-banana-3', '1K')).toBe(33_600);
  expect(geminiImagePublishedPrice('gemini-nano-banana-3', '2K')).toBe(50_400);
  // Twice its 131,072 input limit at $1.50, the 4,096 output allowance at $30, 32,768 thought tokens at $7.50, one image.
  expect(geminiImageCostBound('gemini-nano-banana-3', '1K')).toBe(795_456);
  expect(geminiImageCostBound('gemini-nano-banana-3', '2K')).toBe(812_256);
  // Regional quotes use the row's measured allowances (thought 4,096 minimal / 6,144 medium, 1,536 output beyond the image):
  // 1K $0.1193 / $0.1347 (holds $0.15), 2K $0.1485 / $0.1639 (hold $0.20). 2.1 keeps its capped 3,072 output allowance.
  expect(geminiRegionalLowCostBound('gemini-nano-banana-3', 1120, 895, 400, 'minimal')).toBe(119_328);
  expect(geminiRegionalLowCostBound('gemini-nano-banana-3', 1120, 895, 400, 'medium')).toBe(134_688);
  expect(geminiRegional2KCostBound('gemini-nano-banana-3', 2496, 1664, 400, 'minimal')).toBe(148_512);
  expect(geminiRegional2KCostBound('gemini-nano-banana-3', 2496, 1664, 400, 'medium')).toBe(163_872);
  // Every measured live call fits inside its quote: the largest medium crop call settled at $0.0495.
  expect(IMAGE_PRICES['gemini-nano-banana-3'].regionalThought).toEqual({ minimal: 4096, medium: 6144 });
  expect(geminiImageCostBound('gemini-nano-banana-4', '1K')).toBeNull();
  const usage = (input: number, image: number, thought: number) => ({ total_input_tokens: input, initial_input_tokens: input, total_cached_tokens: 0,
    input_tokens_by_modality: [{ modality: 'text', tokens: 100 }, { modality: 'image', tokens: input - 100 }],
    total_output_tokens: image, output_tokens_by_modality: [{ modality: 'image', tokens: image }], total_tool_use_tokens: 0, total_thought_tokens: thought, total_tokens: input + image + thought });
  // The live 2026-12-08 probe shape: 1,120 image tokens and 217 thought tokens.
  expect(geminiImageActualCost('gemini-nano-banana-3', usage(1524, 1120, 217), '1K')?.chargedMicros).toBe(Math.ceil(1524 * 1.5 + 1120 * 30 + 217 * 7.5));
  // Nano Banana 3 takes no output cap, so a reply beyond 2.1's request cap settles at its real cost instead of failing closed.
  expect(geminiImageActualCost('gemini-nano-banana-3', usage(100_000, 5000, 40_000), '2K')?.chargedMicros).toBe(Math.ceil(100_000 * 1.5 + 5000 * 30 + 40_000 * 7.5));
  expect(geminiImageActualCost(geminiModel, usage(100_000, 5000, 40_000), '2K')).toBeNull();
  expect(geminiImageActualCost(geminiModel, usage(1524, 5000, 217), '2K')).toBeNull();
  expect(geminiImageActualCost('gemini-nano-banana-3', usage(140_000, 1680, 0), '2K')).toBeNull();
  expect(geminiImageActualCost('gemini-nano-banana-3', usage(1524, 70_000, 0), '2K')).toBeNull();
  // Totals that parse without a breakdown are priced conservatively; nothing parseable returns null.
  expect(geminiTotalsOnlyCost('gemini-nano-banana-3', { total_input_tokens: 2000, total_output_tokens: 3000, total_thought_tokens: 500 })?.chargedMicros).toBe(2000 * 1.5 + 3000 * 30 + 500 * 7.5);
  expect(geminiTotalsOnlyCost('gemini-nano-banana-3', { total_input_tokens: -1, total_output_tokens: 3000 })).toBeNull();
  expect(geminiTotalsOnlyCost('gemini-nano-banana-3', undefined)).toBeNull();
  expect(geminiTotalsOnlyCost('unreviewed', { total_input_tokens: 1, total_output_tokens: 1 })).toBeNull();
  expect(geminiNoImageActualCost('gemini-nano-banana-3', { total_input_tokens: 1000, total_output_tokens: 0, total_thought_tokens: 300 })?.chargedMicros).toBe(Math.ceil(1000 * 1.5 + 300 * 7.5));
});

it('prices both crop tiers at the bounded output limit, including carrier size and medium-thinking thought allowance', () => {
  expect(GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS).toBe(3072);
  expect(GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE).toBe(1536);
  // Two admitted carriers at 400 prompt bytes, for both minimal and medium thinking (default is conservative medium).
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'minimal')).toBe(134_688);
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium')).toBe(146_208);
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400)).toBe(146_208);
  expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400, 'minimal')).toBe(163_872);
  expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400, 'medium')).toBe(175_392);
  expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400)).toBe(175_392);
  expect(geminiRegionalLowCostBound('gemini-3.1-flash-lite-image', 1152, 928, 400, 'minimal')).toBe(127_248);
  expect(geminiRegionalLowCostBound('gemini-3.1-flash-lite-image', 1152, 928, 400, 'medium')).toBe(129_552);
  expect(geminiRegional2KCostBound('gemini-3.1-flash-lite-image', 2528, 1696, 400)).toBeNull();
  expect(geminiRegional2KCostBound('unreviewed', 2528, 1696, 400)).toBeNull();
  expect(geminiRegionalLowCostBound(geminiModel, 0, 928, 400)).toBeNull();
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'high' as 'medium')).toBeNull();
});

it('adds one same-photo reference tile to the bound at either thinking level and rejects invalid counts', () => {
  const referenceInputMicros = 2 * 258 * 1.5;
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'minimal', 1)).toBe(134_688 + referenceInputMicros);
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium', 1)).toBe(146_208 + referenceInputMicros);
  expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400, 'minimal', 1)).toBe(163_872 + referenceInputMicros);
  expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400, 'medium', 1)).toBe(175_392 + referenceInputMicros);
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium', 2)).toBeNull();
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium', -1)).toBeNull();
});

it('enforces regional price-bound monotonicity, ceiling fit, and zero under-reservation against worst-case actual cost', () => {
  const focus1KCarriers = [
    [1024, 1024], [848, 1264], [1264, 848], [896, 1200], [1200, 896],
    [928, 1152], [1152, 928], [768, 1376], [1376, 768],
  ] as const;
  const maxRegionalPromptBytes = 650;
  const price = IMAGE_PRICES[geminiModel];

  // Monotonicity across carrier tiles, prompt length, output tier, and thinking level.
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'minimal')!)
    .toBeGreaterThan(geminiRegionalLowCostBound(geminiModel, 1376, 768, 400, 'minimal')!);
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, maxRegionalPromptBytes, 'medium')!)
    .toBeGreaterThan(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium')!);
  expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, maxRegionalPromptBytes, 'medium')!)
    .toBeGreaterThan(geminiRegionalLowCostBound(geminiModel, 1152, 928, maxRegionalPromptBytes, 'medium')!);

  // Every admitted 1K focus carrier stays inside the $0.15 regional service ceiling even at medium thinking.
  for (const [w, h] of focus1KCarriers) {
    const minimal = geminiRegionalLowCostBound(geminiModel, w, h, maxRegionalPromptBytes, 'minimal')!;
    const medium = geminiRegionalLowCostBound(geminiModel, w, h, maxRegionalPromptBytes, 'medium')!;
    expect(medium - minimal).toBe(Math.ceil(GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE * price.textOutput));
    expect(medium).toBeLessThanOrEqual(GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS);

    // Worst-case actual settled cost at max output tokens + medium thought allowance never exceeds the bound.
    const imageTokens = 2 * Math.ceil(w / 768) * Math.ceil(h / 768) * 258;
    const inputTokens = 2 * (imageTokens + maxRegionalPromptBytes + 512);
    const worstActual = geminiImageActualCost(geminiModel, {
      total_input_tokens: inputTokens,
      initial_input_tokens: inputTokens,
      total_output_tokens: GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS,
      total_thought_tokens: GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
      total_tokens: inputTokens + GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS + GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
      total_cached_tokens: 0,
      total_tool_use_tokens: 0,
      input_tokens_by_modality: [{ modality: 'image', tokens: imageTokens }, { modality: 'text', tokens: inputTokens - imageTokens }],
      output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }],
    }, '1K')!;
    expect(medium).toBeGreaterThanOrEqual(worstActual.chargedMicros);
    // Guard against dropping the explicit thought-token allowance or output headroom from the regional bound.
    expect(medium).toBeGreaterThanOrEqual(Math.ceil(
      inputTokens * price.input
      + GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS * price.imageOutput
      + GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE * price.textOutput
      + price.image1K,
    ));
  }

  // Heavy realistic medium thinking (4,096 thought tokens + 1K image + 512 text) also stays well under the 1K bound.
  const heavyThought = geminiImageActualCost(geminiModel, {
    total_input_tokens: 2715,
    initial_input_tokens: 2715,
    total_output_tokens: 1632,
    total_thought_tokens: 4096,
    total_tokens: 2715 + 1632 + 4096,
    total_cached_tokens: 0,
    total_tool_use_tokens: 0,
    input_tokens_by_modality: [{ modality: 'image', tokens: 2300 }, { modality: 'text', tokens: 415 }],
    output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 512 }],
  }, '1K')!;
  expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, maxRegionalPromptBytes, 'medium')!)
    .toBeGreaterThanOrEqual(heavyThought.chargedMicros);

  // 2K regional medium bound covers worst-case 2K actual cost and stays well under the $0.20 2K regional budget.
  const bound2K = geminiRegional2KCostBound(geminiModel, 2528, 1696, maxRegionalPromptBytes, 'medium')!;
  expect(bound2K).toBeLessThanOrEqual(200_000);
  const input2K = 2 * (2 * Math.ceil(2528 / 768) * Math.ceil(1696 / 768) * 258 + maxRegionalPromptBytes + 512);
  const worst2KActual = geminiImageActualCost(geminiModel, {
    total_input_tokens: input2K,
    initial_input_tokens: input2K,
    total_output_tokens: GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS,
    total_thought_tokens: GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
    total_tokens: input2K + GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS + GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
    total_cached_tokens: 0,
    total_tool_use_tokens: 0,
    input_tokens_by_modality: [{ modality: 'image', tokens: 6192 }, { modality: 'text', tokens: input2K - 6192 }],
    output_tokens_by_modality: [{ modality: 'image', tokens: 1680 }],
  }, '2K')!;
  expect(bound2K).toBeGreaterThanOrEqual(worst2KActual.chargedMicros);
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
  { total_input_tokens: 65_537 }, { initial_input_tokens: 65_537 },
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
  const usage = { ...interactionsUsage, total_input_tokens: 65_536, initial_input_tokens: 65_536, total_output_tokens: 4096,
    total_thought_tokens: 32_768, total_tokens: 102_400 };
  expect(geminiImageActualCost(geminiModel, usage, '1K')?.chargedMicros).toBe(466_877);
  expect(geminiImageActualCost('unreviewed', interactionsUsage, '1K')).toBeNull();
  expect(geminiImageActualCost('gemini-3.1-flash-lite-image', interactionsUsage, '2K')).toBeNull();
});

it('prices Gemini no-image usage with text breakdown at text rate, unclassified output at image rate, and fails closed on malformed usage', () => {
  const withTextBreakdown = {
    total_tokens: 4465,
    total_input_tokens: 3558,
    initial_input_tokens: 3558,
    total_output_tokens: 907,
    total_thought_tokens: 0,
    total_cached_tokens: 0,
    total_tool_use_tokens: 0,
    input_tokens_by_modality: [{ modality: 'image', tokens: 3360 }, { modality: 'text', tokens: 198 }],
    output_tokens_by_modality: [{ modality: 'text', tokens: 907 }],
  };
  const withoutBreakdown = {
    total_tokens: 4465,
    total_input_tokens: 3558,
    initial_input_tokens: 3558,
    total_output_tokens: 907,
    total_thought_tokens: 0,
    total_cached_tokens: 0,
    total_tool_use_tokens: 0,
  };
  expect(geminiNoImageActualCost(geminiModel, withTextBreakdown)).toEqual({
    chargedMicros: 12_140,
    usage: {
      textInputTokens: 198,
      imageInputTokens: 3360,
      cachedTextInputTokens: 0,
      cachedImageInputTokens: 0,
      imageOutputTokens: 0,
    },
  });
  expect(geminiNoImageActualCost(geminiModel, withoutBreakdown)).toEqual({
    chargedMicros: 32_547,
    usage: {
      textInputTokens: 3558,
      imageInputTokens: 0,
      cachedTextInputTokens: 0,
      cachedImageInputTokens: 0,
      imageOutputTokens: 0,
    },
  });
  // Partial text breakdown prices only classified text at text rate and remaining unclassified output at image rate.
  expect(geminiNoImageActualCost(geminiModel, {
    total_input_tokens: 3558,
    total_output_tokens: 907,
    total_thought_tokens: 100,
    output_tokens_by_modality: [{ modality: 'text', tokens: 400 }],
  })?.chargedMicros).toBe(Math.ceil(3558 * 1.5 + 507 * 30 + (400 + 100) * 7.5));
  // Bills max(total_input_tokens, initial_input_tokens) and supports Lite rates.
  expect(geminiNoImageActualCost(geminiModel, {
    total_input_tokens: 3558,
    initial_input_tokens: 3600,
    total_output_tokens: 0,
  })?.chargedMicros).toBe(Math.ceil(3600 * 1.5));
  expect(geminiNoImageActualCost('gemini-3.1-flash-lite-image', withTextBreakdown)?.chargedMicros)
    .toBe(Math.ceil(3558 * 0.25 + 907 * 1.5));

  // Image-reply pricing remains unchanged: no-image usage still fails geminiImageActualCost, and image usage keeps exact micros.
  expect(geminiImageActualCost(geminiModel, withTextBreakdown, '1K')).toBeNull();
  expect(geminiImageActualCost(geminiModel, withoutBreakdown, '1K')).toBeNull();
  expect(geminiImageActualCost(geminiModel, interactionsUsage, '1K')?.chargedMicros).toBe(45_870);

  // Malformed or incomplete usage fails closed (returns null so caller keeps the upper-bound quote).
  const malformedCases: readonly unknown[] = [
    null,
    undefined,
    'usage',
    {},
    { total_output_tokens: 907 },
    { total_input_tokens: 3558 },
    { total_input_tokens: 0, total_output_tokens: 0 },
    { ...withoutBreakdown, total_input_tokens: -1 },
    { ...withoutBreakdown, total_input_tokens: '3558' },
    { ...withoutBreakdown, initial_input_tokens: -1 },
    { ...withoutBreakdown, total_output_tokens: 907.5 },
    { ...withoutBreakdown, total_thought_tokens: null },
    { ...withoutBreakdown, total_thought_tokens: 32_769, total_tokens: undefined },
    { ...withoutBreakdown, total_tool_use_tokens: 1 },
    { ...withoutBreakdown, total_cached_tokens: 3559 },
    { ...withoutBreakdown, total_tokens: 4466 },
    { ...withoutBreakdown, total_input_tokens: 131_073, total_tokens: undefined },
    { ...withoutBreakdown, total_output_tokens: 4097, total_tokens: undefined },
    { ...withoutBreakdown, input_tokens_by_modality: 'bad' },
    { ...withoutBreakdown, input_tokens_by_modality: [{ modality: 'audio', tokens: 1 }] },
    { ...withoutBreakdown, input_tokens_by_modality: [{ modality: 'text', tokens: 3559 }] },
    { ...withoutBreakdown, output_tokens_by_modality: [{ modality: 'text', tokens: 908 }] },
    { ...withoutBreakdown, output_tokens_by_modality: [{ modality: 'text', tokens: 10 }, { modality: 'text', tokens: 20 }] },
    { ...withoutBreakdown, output_tokens_by_modality: [{ modality: 'audio', tokens: 1 }] },
  ];
  for (const malformed of malformedCases) {
    expect(geminiNoImageActualCost(geminiModel, malformed)).toBeNull();
  }
  expect(geminiNoImageActualCost('unreviewed', withoutBreakdown)).toBeNull();
  expect(geminiNoImageActualCost('gemini-3.1-flash-lite-image', { ...withoutBreakdown, total_input_tokens: 65_537, total_tokens: undefined })).toBeNull();

  // Spending guard proof on a scratch copy (never modifying the production guard):
  // removing the malformed-usage validation would let tool_use/negative/missing input leak through instead of returning null.
  const brokenScratchNoImageCost = (raw: Record<string, unknown>): number =>
    Math.ceil(Number(raw.total_input_tokens ?? 0) * 1.5 + Number(raw.total_output_tokens ?? 0) * 30);
  expect(brokenScratchNoImageCost({ total_output_tokens: 907 })).toBeGreaterThan(0);
  expect(geminiNoImageActualCost(geminiModel, { total_output_tokens: 907 })).toBeNull();
  expect(brokenScratchNoImageCost({ total_input_tokens: 3558, total_output_tokens: 907, total_tool_use_tokens: 1 })).toBe(32_547);
  expect(geminiNoImageActualCost(geminiModel, { total_input_tokens: 3558, total_output_tokens: 907, total_tool_use_tokens: 1 })).toBeNull();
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
