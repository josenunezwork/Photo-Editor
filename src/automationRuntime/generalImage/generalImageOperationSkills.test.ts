import { expect, it, vi } from 'vitest';
import { measureGeneralImageOperationScene } from '@/lib/automation/generalImage/operationSceneFacts';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { executeGeneralImageLocalSkill } from './generalImageOperationSkills';

it('leaves the backdrop and attached cast shadow byte-exact in a subject-only exposure draft', async () => {
  const width = 220, height = 200;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const subject = x >= 67 && x < 137 && y >= 54 && y < 144;
      const shadow = x >= 43 && x < 113 && y >= 62 && y < 152;
      data.set(subject ? [70, 32, 155, 255] : shadow ? [72, 52, 39, 255] : [240, 239, 238, 255], (y * width + x) * 4);
    }
  }
  const pixels = encodeGeneralImagePixels(width, height, data)!;
  const facts = measureGeneralImageOperationScene(pixels, { width, height })!;
  const shadow = 100 * width + 50;
  const subject = 100 * width + 90;
  expect(facts.frame?.matte[shadow]).toBeGreaterThan(128);
  const draft = await executeGeneralImageLocalSkill({
    kind: 'masked-tone', parameters: { left: 1000, top: 1000, right: 8000, bottom: 8500, targetLuma: 160, direction: 'brighter' },
    variants: [{ exposureMilliEv: 500 }, { exposureMilliEv: 900 }],
  }, {
    facts, source: { ...pixels, id: 'source', name: 'Product', role: 'source' }, binding: null,
    taskId: 'tone', signal: new AbortController().signal, capability: undefined,
    worker: { status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn() },
    canvas: { capture: vi.fn(), publish: vi.fn() },
  });
  expect(draft?.frame.operationRaster?.maskedTone?.mask[shadow]).toBe(0);
  const output = decodeGeneralImagePixels(draft!.pixels)!;
  expect(output.slice(shadow * 4, shadow * 4 + 4)).toEqual(data.slice(shadow * 4, shadow * 4 + 4));
  expect(output[subject * 4]).toBeGreaterThan(data[subject * 4]!);
});
