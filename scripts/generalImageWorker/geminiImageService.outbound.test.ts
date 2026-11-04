import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createExperimentalGeminiFullFrameImageService, createGeminiImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap } from './geminiImageService';

// The lean runner rebinds every outbound body by sha256; response-side processing must never move these digests
// (pinned at 024aa58ee, before drift correction).
const model = 'gemini-nano-banana-2.1';
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
function fixture(width: number, height: number): Pick<GeneralImageServiceRequest, 'source' | 'mask'> {
  const rgba = new Uint8Array(width * height * 4), maskBytes = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4;
    rgba.set([(x * 7 + y * 3) % 256, (x * 2 + y * 11) % 256, (x * 5 + 40) % 256, x % 9 === 0 ? 0 : 255], offset);
    if (x > width / 3 && x < 2 * width / 3 && y > height / 3 && y < 2 * height / 3) maskBytes[offset + 3] = 255;
  }
  const source: GeneralImageAsset = { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' };
  const mask: GeneralImageAsset = { ...encodeGeneralImagePixels(width, height, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' };
  return { source, mask };
}
async function outboundDigest(adapter: ReturnType<typeof createGeminiImageService>, request: GeneralImageServiceRequest, sent: string[]): Promise<string> {
  await adapter.imageEdit(request, new AbortController().signal).catch(() => undefined);
  expect(sent).toHaveLength(1);
  return createHash('sha256').update(sent[0]!).digest('hex');
}

describe('Gemini outbound request bytes', () => {
  it('keeps the padded and full-frame request bodies byte-identical for fixed requests', async () => {
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return new Response('{}', { status: 500 });
    });
    const padded = await outboundDigest(createGeminiImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher }),
      { version: GENERAL_IMAGE_PROTOCOL, taskId: 'outbound', intentEpoch: 0, prompt: 'Recolor the panel.', ...fixture(96, 64), maxCostMicros: cap }, sent);
    sent.length = 0;
    const fullFrameAdapter = createExperimentalGeminiFullFrameImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const identity = await fullFrameAdapter.status(new AbortController().signal);
    const fullFrame = await outboundDigest(fullFrameAdapter,
      { version: GENERAL_IMAGE_PROTOCOL, taskId: 'outbound', intentEpoch: 0, prompt: 'Recolor the panel.', ...fixture(240, 240), maxCostMicros: cap, imageService: identity }, sent);
    expect({ padded, fullFrame }).toEqual({ padded: 'f1038ddd2a584d50ded722f37b7728d3b2ebb8926bb221cc9000b2adba3fc136', fullFrame: '360b7936a3e4e582a9b79f92c59816c9435eb79a240b4cdff3fa0078f1d6239f' });
  });
});
