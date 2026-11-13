import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version } from '@/lib/automation/generalImage/deliveryGateTypes';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';

const cleaned = vi.hoisted(() => ({ calls: [] as { foreground: number; width: number; height: number }[] }));
vi.mock('./samMaskCleanup', async importOriginal => {
  const actual = await importOriginal<typeof import('./samMaskCleanup')>();
  return { ...actual, cleanSamMask: (alpha: Uint8Array, width: number, height: number) => {
    cleaned.calls.push({ foreground: alpha.reduce((sum, value) => sum + (value > 127 ? 1 : 0), 0), width, height });
    return actual.cleanSamMask(alpha, width, height);
  } };
});
import { GeneralImageDeliveryGateCache } from './deliveryGate';

const width = 64, height = 64;

describe('delivery gate mask cleanup', () => {
  it('passes every mask the segmenter returns through the shared cleanup before admitting it', async () => {
    // A 24 × 24 product square plus a 4 × 4 corner speck, as SAM 3.1 sometimes returns.
    const alpha = new Uint8Array(width * height);
    for (let row = 16; row < 40; row++) alpha.fill(255, row * width + 16, row * width + 40);
    for (let row = 0; row < 4; row++) alpha.fill(255, row * width, row * width + 4);
    const bytes = new Uint8Array(width * height * 4); for (let i = 0; i < width * height; i++) bytes.set([200, 40, 30, 255], i * 4);
    const source = encodeGeneralImagePixels(width, height, bytes)!;
    const segment = vi.fn(async (input: Sam31Request): Promise<Sam31Response> => ({ version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width, height,
      modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: input.mode,
      masks: input.mode === 'text' && input.text === 'mailbox' ? [{ alpha8Base64: Buffer.from(alpha).toString('base64'), score: 0.9, scoreKind: 'detector-confidence' }] : [],
      detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 } }));
    const cache = new GeneralImageDeliveryGateCache({ segmenter: { segment } });
    await cache.prepare({ version, taskId: 'task', source, productPrompts: ['mailbox'] }, new AbortController().signal);
    expect(cleaned.calls).toEqual([{ foreground: 24 * 24 + 16, width, height }]);
  });
});
