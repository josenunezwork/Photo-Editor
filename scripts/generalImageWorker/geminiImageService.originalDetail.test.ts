import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createExperimentalGeminiOriginalDetailImageService, createGeminiImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS, GEMINI_IMAGE_ORIGINAL_DETAIL_EXECUTION_REVISION, type ExperimentalGeminiOriginalDetailImageServiceOptions } from './geminiImageService';
import { GEMINI_ORIGINAL_DETAIL_SHARING, prepareGeminiOriginalDetail, type GeminiOriginalDetailContext } from './geminiImageContext';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const cap = GEMINI_IMAGE_MIN_RESERVATION_MICROS, model = 'gemini-nano-banana-2.1';
const sourceBytes = new Uint8Array(1200 * 640 * 4).fill(33);
for (let offset = 3; offset < sourceBytes.length; offset += 4) sourceBytes[offset] = 99;
sourceBytes[3] = 0;
const source: GeneralImageAsset = { ...encodeGeneralImagePixels(1200, 640, sourceBytes)!, id: 'source', name: 'Target', role: 'source' };
const maskBytes = new Uint8Array(sourceBytes.length); maskBytes[(180 * 1200 + 550) * 4 + 3] = 255;
const mask: GeneralImageAsset = { ...encodeGeneralImagePixels(1200, 640, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' };
const originalBytes = Uint8Array.from({ length: 1200 * 913 * 4 }, (_, index) => index % 251);
const original = encodeGeneralImagePixels(1200, 913, originalBytes)!;
const context: GeminiOriginalDetailContext = { sharing: GEMINI_ORIGINAL_DETAIL_SHARING, taskId: 'office', intentEpoch: 2, targetPixelSha256: sha(sourceBytes), maskPixelSha256: sha(maskBytes), originalSourceSha256: sha(originalBytes), original, targetRectInOriginal: { x: 0, y: 0, width: 1200, height: 640 }, detailRectInOriginal: { x: 550, y: 180, width: 180, height: 180 } };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'office', intentEpoch: 2, prompt: 'Correct the requested identity detail using the explicitly shared ORIGINAL reference.', source, mask, maxCostMicros: cap, imageService: { provider: 'gemini', model, executionRevision: GEMINI_IMAGE_ORIGINAL_DETAIL_EXECUTION_REVISION, maxCostMicrosPerCall: cap } };
const options = { apiKey: 'local-test-key', maxCostMicrosPerCall: cap, originalDetail: context };
const signal = () => new AbortController().signal;
const image = jpeg.encode({ width: 1376, height: 768, data: new Uint8Array(1376 * 768 * 4).fill(200) }, 80).data.toString('base64');
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }));
const response = () => new Response(JSON.stringify({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: image }] }] }));
interface Part { type: string; text?: string; mime_type?: string; data?: string }
interface Body { input: Part[]; tools: unknown[]; response_format: unknown; generation_config: unknown; store: boolean }

describe('experimental single ORIGINAL native detail Gemini adapter', () => {
  it('keeps the common target/mask envelope and restoration, appends exactly one native PNG with derived mapping', async () => {
    const bodies: Body[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => { if (init?.method !== 'POST') return catalog(); bodies.push(JSON.parse(String(init.body)) as Body); return response(); });
    const ordinary = createGeminiImageService({ ...options, fetcher });
    const experimental = createExperimentalGeminiOriginalDetailImageService({ ...options, fetcher });
    expect((await ordinary.status(signal())).executionRevision).toBe('gemini-image-jpeg-v4');
    expect((await experimental.status(signal())).executionRevision).toBe(GEMINI_IMAGE_ORIGINAL_DETAIL_EXECUTION_REVISION);
    const baseline = await ordinary.imageEdit({ ...request, imageService: undefined }, signal()), result = await experimental.imageEdit(request, signal());
    expect(result).toEqual({ ...baseline, disclosure: result.disclosure });
    expect(baseline.disclosure).toMatchObject({ scope: 'full-frame', referenceCount: 0 });
    expect(result.disclosure).toMatchObject({ scope: 'full-frame', referenceCount: 1 });
    expect(result.disclosure!.outboundBytes).toBeGreaterThan(baseline.disclosure!.outboundBytes);
    expect(result.measurements).toMatchObject({ carrierWidth: 1376, carrierHeight: 768, carrierSourceX: 88, carrierSourceY: 64, transportResampled: 0 });
    expect(bodies[1]).toEqual({ ...bodies[0], input: [...bodies[0]!.input, ...bodies[1]!.input.slice(4)] });
    expect(bodies[0]!.input).toHaveLength(4); expect(bodies[1]!.input).toHaveLength(6);
    expect(bodies[1]!.input.map(part => part.type)).toEqual(['text', 'image', 'text', 'image', 'text', 'image']);
    expect(bodies[1]!.input.filter(part => part.type === 'image')).toHaveLength(3);
    expect(bodies[1]!.input[4]!.text).toContain('read-only native ORIGINAL identity reference');
    expect(bodies[1]!.input[4]!.text).toContain('offset {"x":88,"y":64}');
    expect(bodies[1]!.input[4]!.text).toContain('carrier {"x":638,"y":244,"width":180,"height":180}');
    const detail = await decodePngPixels(Buffer.from(bodies[1]!.input[5]!.data!, 'base64'));
    expect([detail.width, detail.height]).toEqual([180, 180]);
    for (let y = 0; y < 180; y++) expect(detail.data.slice(y * 180 * 4, (y + 1) * 180 * 4)).toEqual(originalBytes.slice(((180 + y) * 1200 + 550) * 4, ((180 + y) * 1200 + 730) * 4));
    const actual = decodeGeneralImagePixels(result.pixels)!;
    expect(actual.slice(0, 4)).toEqual(sourceBytes.slice(0, 4));
    expect(actual[(180 * 1200 + 550) * 4 + 3]).toBe(99);
  });
  it('rejects wrong task, epoch, target, mask or native target dimensions before any network call', async () => {
    for (const bad of [{ ...request, imageService: undefined }, { ...request, imageService: { ...request.imageService!, executionRevision: 'gemini-image-jpeg-v4' } }, { ...request, imageService: { ...request.imageService!, model: 'other' } }, { ...request, taskId: 'other' }, { ...request, intentEpoch: 3 }, { ...request, source: { ...source, rgbaBase64: original.rgbaBase64 } }, { ...request, mask: null }, { ...request, mask: { ...mask, rgbaBase64: source.rgbaBase64 } }, { ...request, source: { ...source, width: 640, height: 1200 } }]) {
      const fetcher = vi.fn<typeof fetch>(async () => catalog());
      await expect(createExperimentalGeminiOriginalDetailImageService({ ...options, fetcher }).imageEdit(bad, signal())).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
      expect(fetcher).not.toHaveBeenCalled();
    }
  });
  it('refuses unknown images, URLs, unreviewed sharing, wrong ORIGINAL identity and nonnative or uncontained rectangles', () => {
    for (const patch of [{ additionalReferences: [original] }, { original: { ...original, uri: 'https://example.test/image.png' } }, { sharing: 'unreviewed' }, { originalSourceSha256: '0'.repeat(64) }, { detailRectInOriginal: { x: 550, y: 180, width: 513, height: 180 } }, { detailRectInOriginal: { x: 550, y: 630, width: 180, height: 180 } }, { targetRectInOriginal: { x: 0, y: 400, width: 1200, height: 640 } }]) expect(() => createExperimentalGeminiOriginalDetailImageService({ ...options, originalDetail: { ...context, ...patch } } as unknown as ExperimentalGeminiOriginalDetailImageServiceOptions)).toThrow('not admitted');
    expect(() => createExperimentalGeminiOriginalDetailImageService({ ...options, imageSize: '2K' } as unknown as ExperimentalGeminiOriginalDetailImageServiceOptions)).toThrow('1K');
    try { createExperimentalGeminiOriginalDetailImageService({ ...options, originalDetail: { ...context, originalSourceSha256: '0'.repeat(64) } }); throw new Error('Expected refusal.'); } catch (error) { expect(error).toMatchObject({ kind: 'input', dispatch: 'notSent' }); }
  });
  it('does not dispatch an image after the bound request changes during catalog resolution', async () => {
    let release!: (response: Response) => void, entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const fetcher = vi.fn<typeof fetch>(async () => new Promise(resolve => { release = resolve; entered(); }));
    const mutable = { ...request };
    const pending = createExperimentalGeminiOriginalDetailImageService({ ...options, fetcher }).imageEdit(mutable, signal());
    await started; mutable.intentEpoch = 3; release(catalog());
    await expect(pending).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('snapshots prepared ORIGINAL data and rectangle fields without retaining mutable input objects', async () => {
    const mutable = { ...context, original: { ...original }, detailRectInOriginal: { ...context.detailRectInOriginal }, targetRectInOriginal: { ...context.targetRectInOriginal } };
    const prepared = prepareGeminiOriginalDetail(mutable);
    mutable.original.rgbaBase64 = source.rgbaBase64; mutable.detailRectInOriginal.x = 0; mutable.targetRectInOriginal.width = 1; mutable.taskId = 'other';
    expect(prepared.taskId).toBe('office'); expect(prepared.detailRectInOriginal.x).toBe(550); expect(prepared.targetRectInOriginal.width).toBe(1200);
    expect(Object.isFrozen(prepared)).toBe(true); expect(Object.isFrozen(prepared.detailRectInOriginal)).toBe(true);
    expect(prepared).not.toHaveProperty('original');
    const detail = await decodePngPixels(Buffer.from(prepared.pngBase64, 'base64'));
    expect(detail.data.slice(0, 4)).toEqual(originalBytes.slice((180 * 1200 + 550) * 4, (180 * 1200 + 550) * 4 + 4));
  });
  it('withholds a paid response if the bound task changes after dispatch', async () => {
    const mutable = { ...request };
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => { if (init?.method !== 'POST') return catalog(); mutable.intentEpoch = 3; return response(); });
    await expect(createExperimentalGeminiOriginalDetailImageService({ ...options, fetcher }).imageEdit(mutable, signal())).rejects.toMatchObject({ kind: 'invalid', dispatch: 'sent' });
  });

});
