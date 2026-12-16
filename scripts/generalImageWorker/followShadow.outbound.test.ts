import { expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap } from './geminiImageService';

// The blue channel of the soft-zone picture tells the local worker where its composition may follow a lifted shadow.
// It is between the app and the worker: a provider that received it would be told about pixels the person never sent it to.
it('the shadow allowance never changes a byte of what is sent to the provider', async () => {
  const width = 400, height = 300, model = 'gemini-nano-banana-2.1';
  const rgba = new Uint8Array(width * height * 4), mask = new Uint8Array(rgba.length), zone = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    rgba.set([(x * 7 + y * 3) % 256, (x * 2 + y * 11) % 256, (x * 5 + 40) % 256, 255], o);
    if (x >= 180 && x < 220 && y >= 130 && y < 160) mask[o + 3] = 255;
    zone.set([x >= 190 && x < 210 && y >= 140 && y < 150 ? 255 : 0, x > 300 ? 255 : 0, 0, 255], o);
  }
  const follow = zone.slice();
  for (let i = 0; i < width * height; i++) if (!mask[i * 4 + 3]) follow[i * 4 + 2] = 255;
  const sent: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
    sent.push(String(init.body));
    return new Response('{}', { status: 500 });
  });
  const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
  const imageService = await adapter.status(new AbortController().signal);
  for (const softZone of [zone, follow]) {
    const request: GeneralImageServiceRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'follow-outbound', intentEpoch: 0, prompt: 'Remove the mark.',
      source: { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' },
      mask: { ...encodeGeneralImagePixels(width, height, mask)!, id: 'mask', name: 'Mask', role: 'mask' },
      imageService, cropOnly: true, quality: 'low', patchKind: 'remove', maxCostMicros: cap,
      softZone: encodeGeneralImagePixels(width, height, softZone)!,
    };
    await adapter.imageEdit(request, new AbortController().signal).catch(() => undefined);
  }
  expect(sent).toHaveLength(2);
  expect(sent[1]).toBe(sent[0]);
});
