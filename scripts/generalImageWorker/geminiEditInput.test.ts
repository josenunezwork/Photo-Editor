import { describe, expect, it } from 'vitest';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { geminiMaskFreeBrief, geminiRegionalPromptBytes } from './geminiEditInput';
import { GEMINI_HARD_MASK_LIMITS, geminiHardMaskImageSize } from './geminiHardMask';
import { GEMINI_IMAGE_DEFAULT_MODEL, GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS } from './geminiImageService';
import { geminiRegional2KCostBound, geminiRegionalLowCostBound } from './imagePrices';

const size = { width: 900, height: 900 };
const box = { x: 40, y: 380, width: 160, height: 140 };

describe('geminiMaskFreeBrief on a removal', () => {
  it('keeps the object named when the mask picture is dropped', () => {
    const brief = paidPatchPrompt('the surface continuing unbroken where the white ribbed cup was', { kind: 'remove', ...size });
    const sent = geminiMaskFreeBrief(brief, box, size.width, size.height)!;
    expect(sent).toContain('In the left part of Image 1, remove the white ribbed cup, together with any shadow. Fill the space');
    expect(sent).not.toMatch(/defect|mask|Image 2|marked/u);
  });

  it('still points at the place when no name is known', () => {
    const sent = geminiMaskFreeBrief(paidPatchPrompt('', { kind: 'remove', ...size }), box, size.width, size.height)!;
    expect(sent).toContain('On the single defect in the left part of Image 1, leaving every neighbouring object exactly as it is, remove that defect. Fill');
    expect(sent).not.toMatch(/mask|Image 2|marked/u);
  });
});

it('the longest removal wording never changes which crop fits the regional hold', () => {
  const name = '\u00e9'.repeat(60);
  const { minEdge, maxPixels, maxAspect } = GEMINI_HARD_MASK_LIMITS;
  const changed: string[] = [];
  for (let width = minEdge; width <= maxPixels / minEdge; width += 128) {
    for (let height = minEdge; width * height <= maxPixels; height += 128) {
      if (Math.max(width / height, height / width) > maxAspect) continue;
      const text = paidPatchPrompt(`the surface continuing unbroken where the ${name} was`,
        { kind: 'remove', width, height, frameEdges: ['top', 'right', 'bottom', 'left'] });
      const price = geminiHardMaskImageSize(width, height) === '2K' ? geminiRegional2KCostBound : geminiRegionalLowCostBound;
      const fits = (words: string) => price(GEMINI_IMAGE_DEFAULT_MODEL, width, height, geminiRegionalPromptBytes(width, height, words), 'minimal', 0)!
        <= GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS;
      if (fits(text) !== fits('')) changed.push(`${String(width)}x${String(height)}`);
    }
  }
  expect(changed).toEqual([]);
});
