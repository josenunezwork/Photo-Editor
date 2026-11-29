import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { renderRetainedOperationRaster, type GeneralImageRetainedOperationRaster } from '@/lib/automation/generalImage/operationPlanRunner';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { readImageRgba } from './imageIo';
import { RemovalMaskReceipts } from './removalMaskReceipts';

it('retains exact worker inputs, separates refusals from writes, and observes the native clip without altering the draft', async () => {
  const out = await mkdtemp(join(tmpdir(), 'eval-removal-receipts-'));
  try {
    const source = { width: 3, height: 1, data: Uint8Array.of(20, 30, 40, 255, 50, 60, 70, 255, 90, 95, 100, 255) };
    const patch = { ...source, data: Uint8Array.of(200, 20, 40, 255, 50, 60, 70, 255, 90, 95, 100, 255) };
    const pixels = encodeGeneralImagePixels(3, 1, patch.data)!;
    const alpha = Uint8Array.of(255, 8, 0);
    const request = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'eval-test', kind: 'lama' as const,
      crop: encodeGeneralImagePixels(3, 1, source.data)!, alpha8Base64: Buffer.from(alpha).toString('base64'),
    };
    const receipts = new RemovalMaskReceipts();
    const result = { kind: 'pixels', pixels, summary: 'filled', measurements: { inpaintPixels: 2 } } as const;
    expect(await receipts.observe(request, async () => result)).toBe(result);
    await receipts.observe(request, async () => ({ kind: 'refused', sourceKind: 'inpaint:lama', reason: 'no context' }));
    const operation: GeneralImageRetainedOperationRaster = { steps: [], tone: [], programSteps: [{
      kind: 'masked-patch', patch: { sourceSize: source, patch, mask: alpha, featherPx: 0, detail: 'none',
        nativeWriteLimit: () => Uint8Array.of(0, 100, 255) },
    }] };
    expect(renderRetainedOperationRaster(source, receipts.observePublication(source, operation)))
      .toEqual(renderRetainedOperationRaster(source, operation));
    await receipts.save(out);
    const mask = async (file: string) => (await readImageRgba(join(out, file))).data.filter((_, i) => i % 4 === 0);
    expect(await mask('1-lama-grounding.png')).toEqual(alpha);
    expect(await mask('1-lama-worker-write.png')).toEqual(Uint8Array.of(255, 255, 0));
    expect(await mask('2-lama-worker-write.png')).toEqual(Uint8Array.of(0, 0, 0));
    expect(await mask('published-step-1-write.png')).toEqual(Uint8Array.of(0, 8, 0));
    expect(JSON.parse(await readFile(join(out, 'receipts.json'), 'utf8'))).toMatchObject({
      routes: [{ outcome: 'pixels', measurements: { inpaintPixels: 2 } }, { outcome: 'refused' }],
      unsupportedPublicationGrid: false,
    });
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
