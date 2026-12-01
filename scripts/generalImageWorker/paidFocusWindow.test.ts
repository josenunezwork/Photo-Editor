import { expect, it } from 'vitest';
import { planOpenAIFocusWindow } from './openAIImageService';
import { selectGeminiFullFramePlan } from './geminiImageService';

const dimensions = { width: 1200, height: 1200 };
function mark(width: number, height: number, x0 = 300, y0 = 300) {
  const mask = new Uint8Array(dimensions.width * dimensions.height * 4);
  for (let y = y0; y < y0 + height; y++) for (let x = x0; x < x0 + width; x++) {
    mask[(y * dimensions.width + x) * 4 + 3] = 255;
  }
  return mask;
}

it.each([[120, 50], [400, 400]])('plans a bounded native-sized crop for a %d × %d mark', (width, height) => {
  const mask = mark(width, height);
  const openAI = planOpenAIFocusWindow(mask, 1200, 1200, { width: 1200, height: 1200 }, true);
  const gemini = selectGeminiFullFramePlan(1200, 1200, mask, 'Continue the surrounding surface.', 'auto', 'off', false, null, true);
  expect(openAI?.mapping).toMatchObject({ carrierWidth: 1024, carrierHeight: 1024 });
  for (const focus of [openAI, gemini?.focus]) {
    expect(focus).toBeTruthy();
    expect(Math.min(focus!.width, focus!.height)).toBeGreaterThanOrEqual(256);
    expect(Math.max(focus!.mapping.scaleX, focus!.mapping.scaleY)).toBeLessThanOrEqual(4);
    expect(Math.min(focus!.mapping.scaleX, focus!.mapping.scaleY)).toBeGreaterThanOrEqual(1);
  }
});

it('has no whole-frame fallback for a crop-only request', () => {
  const mask = mark(1190, 1190, 5, 5);
  expect(planOpenAIFocusWindow(mask, 1200, 1200, { width: 1200, height: 1200 }, true)).toBeNull();
  expect(selectGeminiFullFramePlan(1200, 1200, mask, 'Continue the surrounding surface.', 'auto', 'off', false, null, true)).toBeNull();
});

it('can crop a corner footprint occupying 72% of a frame with room for native context', () => {
  const side = 1100;
  const mask = new Uint8Array(side * side * 4);
  for (let y = 0; y < 934; y++) for (let x = 0; x < 934; x++) mask[(y * side + x) * 4 + 3] = 255;
  const focus = planOpenAIFocusWindow(mask, side, side, { width: 1024, height: 1024 }, true);
  expect(focus).toMatchObject({ x: 0, y: 0, width: 1014, height: 1014 });
});
