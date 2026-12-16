import { WorkerComputePool, withWorkerComputePool } from './computePool';
import * as computePool from './computePool';
import * as jpegDecode from './geminiJpegDecode';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION as diagnosticRevision, parseGeneralImageImageResponseDiagnostic } from '@/lib/automation/generalImage/errors';
import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { hasExpectedGeminiJpegGeometry } from './geminiJpegDecode';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createExperimentalGeminiFullFrameImageService, createGeminiFullFrameImageService, createGeminiImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS, GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS, summarizeGeminiResponseEnvelope } from './geminiImageService';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { ImageServiceFailure, isImageQuotaRefusal } from './imageServiceFailure';
import { createPaidImageCallRunner, getAdapterSettlementEvidence } from './paidImageCall';
import { geminiImageCostBound, geminiImagePublishedPrice, geminiRegional2KCostBound, geminiRegionalLowCostBound } from './imagePrices';
import { createGeminiFrameMapping, mapGeminiFullFrame, pasteGeminiFullFrame, prepareGeminiFullFrame } from './geminiFrameMapping';
import { restoreGenerativeDetail } from './generativeDetailRestoration';
import { guardGenerativeDetail } from './localDetailGuard';
import { withImageEscalationAudit } from './imageEscalationReceipt';

const model = 'gemini-nano-banana-2.1' as const;
const cap = GEMINI_IMAGE_MIN_RESERVATION_MICROS;
const pixels = encodeGeneralImagePixels(2, 2, Uint8Array.from([10, 20, 30, 42, 50, 60, 70, 255, 0, 0, 0, 0, 1, 2, 3, 4]))!;
const source: GeneralImageAsset = { ...pixels, id: 'source', name: 'Source', role: 'source' };
const mask: GeneralImageAsset = { ...encodeGeneralImagePixels(2, 2, Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 255]))!, id: 'mask', name: 'Mask', role: 'mask' };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'test', intentEpoch: 0, prompt: 'Change the fabric.', source, mask, maxCostMicros: cap };
const signal = () => new AbortController().signal;
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
function output(data: string, overrides: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data }] }], ...overrides }), { status: 200 });
}
const canvasWidth = 1024, canvasHeight = 1024;
const changed = new Uint8Array(canvasWidth * canvasHeight * 4);
changed.fill(200);
const image = jpeg.encode({ width: canvasWidth, height: canvasHeight, data: changed }, 100).data.toString('base64');
const capturedUsage = {
  total_tokens: 2501, total_input_tokens: 1161, initial_input_tokens: 1161, total_cached_tokens: 0,
  input_tokens_by_modality: [{ modality: 'text', tokens: 41 }, { modality: 'image', tokens: 1120 }],
  total_output_tokens: 1340, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }],
  total_tool_use_tokens: 0, total_thought_tokens: 0,
};

// Tiny or protected-only masks leave no calibration ring (2); full-frame permission has no outside at all (1).
const driftSkipped = (code: number) => ({ driftDeltaEOutsideBefore: 0, driftDeltaEOutsideAfter: 0, driftCalibrationPixels: 0, driftSkipCode: code });
function service(fetcher: typeof fetch) { return createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher }); }

describe('Gemini image service', () => {
  it('records exact JSON bytes before the fixed recipient receives the image body', async () => {
    let receipt: { requestBytes: number } | undefined;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method !== 'POST') return catalog();
      expect(receipt).toMatchObject({
        recipient: String(url), model, executionRevision: 'gemini-image-jpeg-v4', requestBytes: Buffer.byteLength(String(init.body)),
        crop: { x: 0, y: 0, width: 2, height: 2 }, quotedMicros: expect.any(Number),
      });
      expect(String(init.body)).not.toContain('Private source filename');
      return Response.json({}, { status: 500 });
    });
    const adapter = service(fetcher);
    const descriptor = await adapter.status(signal());
    await expect(withImageEscalationAudit(descriptor, async body => {
      receipt = body;
      return true;
    }, () => adapter.imageEdit({ ...request, source: { ...source, name: 'Private source filename' } }, signal())))
      .rejects.toMatchObject({ dispatch: 'sent' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(receipt).toBeDefined();
  });

  it('lets a queued worker cancellation win after encoding the request and before the POST', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? Response.json({}, { status: 500 }) : catalog());
    const run = computePool.runWorkerRaster;
    let preparations = 0;
    const raster = vi.spyOn(computePool, 'runWorkerRaster').mockImplementation(async (signal, operation) => {
      const result = await run(signal, operation);
      if (++preparations === 2) setImmediate(() => controller.abort());
      return result;
    });
    try {
      await expect(service(fetcher).imageEdit(request, controller.signal)).rejects.toMatchObject({ dispatch: 'notSent' });
      expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    } finally {
      raster.mockRestore();
    }
  });

  it('releases the full hold when Stop cancels queued preparation before dispatch', async () => {
    const pool = new WorkerComputePool({ slots: 1 });
    let release!: () => void;
    const work = pool.run('docker', signal(), () => new Promise<void>(resolve => { release = resolve; }));
    const ledger = createInMemoryImageReservationLedger();
    const assignmentId = 'asg-queued-stop';
    await ledger.checkOrCreateAssignment(assignmentId, cap);
    const runner = createPaidImageCallRunner(() => ledger);
    const reservationId = (await runner.reserveSingle({ assignmentId, taskId: request.taskId, reservedMicros: cap }))!;
    const fetcher = vi.fn<typeof fetch>();
    const adapter = service(fetcher);
    const abort = new AbortController();
    const pending = withWorkerComputePool(pool, () => runner.dispatchReserved({
      reservationId, assignmentId, reservedMicros: cap, signal: abort.signal,
      dispatch: adapterSignal => adapter.imageEdit(request, adapterSignal),
    }));
    try {
      await expect.poll(() => pool.status().queued).toBe(1);
      abort.abort();
      await expect(pending).resolves.toMatchObject({ kind: 'notSent' });
      expect(fetcher).not.toHaveBeenCalled();
      expect(ledger.assignmentSnapshot(assignmentId)).toMatchObject({ unconfirmedMicros: 0, heldMicros: 0, settledMicros: 0 });
    } finally {
      abort.abort();
      release();
      await Promise.allSettled([pending, work]);
      pool.close();
    }
  });

  it('resolves the catalog once, binds the selected model, and preserves protected pixels and alpha', async () => {
    let body: Record<string, unknown> | null = null;
    let headers: HeadersInit | undefined;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method !== 'POST') return catalog();
      expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
      body = JSON.parse(String(init.body)) as Record<string, unknown>;
      headers = init.headers;
      expect(init.redirect).toBe('error');
      return output(image, {
        object: 'interaction', service_tier: 'standard',
        usage: capturedUsage,
        steps: [{ type: 'thought', signature: 'fixture-signature' }, { type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: image }] }],
      });
    });
    const adapter = service(fetcher);
    const [first, second] = await Promise.all([adapter.status(signal()), adapter.status(signal())]);
    expect(first).toEqual({ provider: 'gemini', model, maxCostMicrosPerCall: cap, executionRevision: 'gemini-image-jpeg-v4' });
    expect(second).toEqual(first);
    const result = await adapter.imageEdit(request, signal());
    expect(fetcher).toHaveBeenCalledTimes(2);
    // The masked pixel uses the 2 px inward linear-light feather. The protected pixels and alpha stay exact.
    expect(decodeGeneralImagePixels(result.pixels)).toEqual(Uint8Array.from([10, 20, 30, 42, 114, 117, 121, 255, 0, 0, 0, 0, 106, 106, 106, 4]));
    expect(result).toMatchObject({
      chargedMicros: 41_942, costStatus: 'actual', reservedMicros: cap,
      usage: { textInputTokens: 41, imageInputTokens: 1120, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 },
    });
    expect(result.measurements).toEqual({ sourceWidth: 2, sourceHeight: 2, carrierWidth: 1024, carrierHeight: 1024, carrierSourceX: 511, carrierSourceY: 511, carrierSourceAreaFraction: 4 / (1024 * 1024), providerOutputWidth: 1024, providerOutputHeight: 1024, transportResampled: 0, ...driftSkipped(2), carrierRegistrationChecked: 1, boundarySpillChecked: 1, outsideFeatherMaxDelta: 0, detailRestorationVersion: 3, detailSourceFraction: 0, detailCandidateFraction: 1 });
    expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
    expect(headers).toEqual({ 'x-goog-api-key': 'local-test-key', 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' });
    expect(body).toMatchObject({ model, store: false, tools: [], generation_config: { max_output_tokens: 4096, tool_choice: 'none' }, response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '1:1', image_size: '1K' } });
    expect((body as unknown as { response_format: unknown }).response_format).toEqual({ type: 'image', mime_type: 'image/jpeg', aspect_ratio: '1:1', image_size: '1K' });
    const input = (body as unknown as { input: Array<{ type: string; data?: string }> }).input;
    expect(input.filter(item => item.type === 'image')).toHaveLength(2);
    const guide = await decodePngPixels(Buffer.from(input[3]!.data!, 'base64'));
    const left = (511 * 1024 + 511) * 4;
    expect(Array.from(guide.data.slice(left, left + 8))).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
  });
  it('retains the bound when usage is missing', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(image, { usage: undefined }) : catalog());
    const result = await service(fetcher).imageEdit(request, signal());
    expect(result).toMatchObject({ chargedMicros: 598_848, costStatus: 'upper-bound' });
    expect(result).not.toHaveProperty('usage');
    expect(result).not.toHaveProperty('usageStatus');
  });
  it('settles parseable totals with an inconsistent breakdown as actual, at the larger of their price and the quote', async () => {
    const inconsistent = { ...capturedUsage, output_tokens_by_modality: [{ modality: 'image', tokens: 1341 }] };
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(image, { usage: inconsistent }) : catalog());
    const result = await service(fetcher).imageEdit(request, signal());
    // Totals price 1,161 x $1.50 + 1,340 x $30 = $0.0419, below the $0.5988 quote, so the quote is recorded as actual.
    expect(result).toMatchObject({ chargedMicros: 598_848, costStatus: 'actual', usage: { textInputTokens: 1161, imageInputTokens: 0, imageOutputTokens: 1340 } });
    // Totals above the quote are recorded at their own price.
    const heavy = { ...inconsistent, total_input_tokens: 60_000, initial_input_tokens: 60_000, total_output_tokens: 20_000, total_thought_tokens: 10_000, total_tokens: 90_000 };
    const heavyFetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(image, { usage: heavy }) : catalog());
    expect(await service(heavyFetcher).imageEdit(request, signal())).toMatchObject({ chargedMicros: 60_000 * 1.5 + 20_000 * 30 + 10_000 * 7.5, costStatus: 'actual' });
  });
  it('uses an unscaled, centered non-square canvas and restores source alpha', async () => {
    const sourcePixels = encodeGeneralImagePixels(3, 2, Uint8Array.from({ length: 24 }, (_, index) => index % 4 === 3 ? 99 : 33))!;
    const tall = new Uint8Array(1264 * 848 * 4).fill(180);
    const png = jpeg.encode({ width: 1264, height: 848, data: tall }, 100).data.toString('base64');
    let ratio: unknown;
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      ratio = (JSON.parse(String(init.body)) as { response_format: { aspect_ratio: string } }).response_format.aspect_ratio;
      return output(png);
    });
    const result = await service(fetcher).imageEdit({ ...request, source: { ...source, ...sourcePixels }, mask: null }, signal());
    expect(ratio).toBe('3:2');
    expect(result.measurements).toEqual({ sourceWidth: 3, sourceHeight: 2, carrierWidth: 1264, carrierHeight: 848, carrierSourceX: 630, carrierSourceY: 423, carrierSourceAreaFraction: 6 / (1264 * 848), providerOutputWidth: 1264, providerOutputHeight: 848, transportResampled: 0, ...driftSkipped(1), detailRestorationVersion: 3, detailSourceFraction: 0, detailCandidateFraction: 1 });
    expect(Array.from(decodeGeneralImagePixels(result.pixels)!)).toEqual(Array.from({ length: 24 }, (_, index) => index % 4 === 3 ? 99 : 180));
  });
  it('stays on the priced default beside a newer preview and fails closed on inadequate cost reservation', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }, { name: 'models/gemini-nano-banana-3' }, { name: 'models/gemini-nano-banana-3.1-preview' }] })));
    await expect(createGeminiImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher }).status(signal())).resolves.toMatchObject({ model: 'gemini-nano-banana-3' });
    await expect(service(fetcher).status(signal())).resolves.toMatchObject({ model });
    expect(() => createGeminiImageService({ model, apiKey: 'key', maxCostMicrosPerCall: GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS - 1 })).toThrow();
    await expect(service(fetcher).imageEdit({ ...request, maxCostMicros: 795_455 }, signal())).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  });
  it('rejects unsupported source geometry before sending data', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => catalog());
    const huge = encodeGeneralImagePixels(2049, 769, new Uint8Array(2049 * 769 * 4))!;
    await expect(service(fetcher).imageEdit({ ...request, source: { ...source, ...huge }, mask: null }, signal())).rejects.toThrow('dimensions');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects incomplete, multiple or wrong-size output without forwarding an image', async () => {
    const wrong = jpeg.encode({ width: 1, height: 1, data: new Uint8Array(4) }, 100).data.toString('base64');
    const invalid = [
      output(image, { status: 'in_progress' }),
      output(image, { steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: image }, { type: 'image', mime_type: 'image/jpeg', data: image }] }] }),
      output(wrong),
      output(image, { steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: image, uri: 'https://example.test/image' }] }] }),
      output(image, { steps: [{ type: 'function_call', name: 'unexpected' }, { type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: image }] }] }),
    ];
    for (const response of invalid) {
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? response : catalog());
      await expect(service(fetcher).imageEdit({ ...request, mask: null }, signal())).rejects.toThrow('one admitted JPEG');
    }
  });
  it('discards a response that arrives after Stop', async () => {
    let release!: (value: Response) => void, started!: () => void;
    const dispatched = new Promise<void>(resolve => { started = resolve; });
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? new Promise(resolve => { release = resolve; started(); }) : catalog());
    const adapter = service(fetcher), abort = new AbortController();
    await adapter.status(signal());
    const pending = adapter.imageEdit({ ...request, mask: null }, abort.signal);
    await dispatched;
    abort.abort();
    release(output(image));
    await expect(pending).rejects.toMatchObject({
      name: 'ImageServiceFailure',
      dispatch: 'sent',
      receipt: { chargedMicros: 598_848, costStatus: 'upper-bound', reservedMicros: cap },
    });
  });
  it('aborts the catalog lookup when its last waiter cancels', async () => {
    let catalogSignal: AbortSignal | null = null;
    const fetcher = vi.fn<typeof fetch>((_url, init) => {
      catalogSignal = init?.signal ?? null;
      return new Promise((_resolve, reject) => catalogSignal!.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError'))));
    });
    const adapter = service(fetcher), aborted = new AbortController();
    const first = adapter.status(aborted.signal);
    aborted.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect((catalogSignal as AbortSignal | null)?.aborted).toBe(true);
  });
  it('lets one waiter cancel without cancelling another catalog waiter', async () => {
    let release!: (value: Response) => void;
    const fetcher = vi.fn<typeof fetch>(() => new Promise(resolve => { release = resolve; }));
    const adapter = service(fetcher), aborted = new AbortController();
    const first = adapter.status(aborted.signal), second = adapter.status(signal());
    aborted.abort();
    release(catalog());
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(second).resolves.toMatchObject({ model });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('Gemini scope-specific pricing', () => {
  const width = 960, height = 720;
  const photo = new Uint8Array(width * height * 4).fill(200);
  const coverage = new Uint8Array(photo.length);
  for (let y = 324; y < 396; y++) coverage.fill(255, (y * width + 440) * 4, (y * width + 520) * 4);
  const regionalRequest = {
    ...request, source: { ...source, ...encodeGeneralImagePixels(width, height, photo)! },
    mask: { ...mask, ...encodeGeneralImagePixels(width, height, coverage)! }, cropOnly: true as const,
  };

  it.each([
    ['low', '1K', 150_000],
    ['high', '2K', 200_000],
  ] as const)('admits an explicitly cropped %s edit with a %s carrier and bounded output', async (quality, imageSize, allowance) => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) =>
      init?.method === 'POST' ? Response.json({}, { status: 500 }) : catalog());
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'fixture', imageSize: '2K', maxCostMicrosPerCall: 500_000, fetcher });
    const imageService = await adapter.status(signal());
    let quote = 0;
    const scoped = { ...regionalRequest, imageService, quality, maxCostMicros: allowance };
    await expect(withImageEscalationAudit(imageService, async evidence => {
      quote = evidence.quotedMicros;
      return true;
    }, () => adapter.imageEdit(scoped, signal()))).rejects.toMatchObject({ dispatch: 'sent' });
    const posts = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts).toHaveLength(1);
    const body = JSON.parse(String(posts[0]![1]?.body)) as { input: Array<{ type: string; text?: string }> };
    expect(body).toMatchObject({
      input: [{ type: 'text', text: expect.stringMatching(/^Edit Image 1 in place to return the/u) },
        { type: 'text', text: expect.stringMatching(/^Image 1:/u) }, { type: 'image' },
        { type: 'text', text: expect.stringMatching(/^Image 2:/u) }, { type: 'image' }],
      generation_config: { max_output_tokens: 3072, thinking_level: 'minimal', tool_choice: 'none' },
      response_format: { image_size: imageSize },
    });
    const dimensions = /\((\d+)x(\d+) px\)/u.exec(body.input[1]!.text!)!;
    const textBytes = body.input.reduce((total, part) => total + Buffer.byteLength(part.text ?? ''), 0);
    const costBound = imageSize === '1K' ? geminiRegionalLowCostBound : geminiRegional2KCostBound;
    expect(quote).toBe(costBound(model, Number(dimensions[1]), Number(dimensions[2]), textBytes, 'minimal'));
    expect(quote).toBeGreaterThan(0);
    expect(quote).toBeLessThanOrEqual(allowance);
    fetcher.mockClear();
    await expect(adapter.imageEdit({ ...scoped, maxCostMicros: quote - 1 }, signal())).rejects.toMatchObject({
      kind: 'billing', dispatch: 'notSent', reason: 'allowance-insufficient',
    });
    expect(fetcher).not.toHaveBeenCalled();
    console.info(`Gemini regional cap ${imageSize}: reached=2 triggered=2 adversarialRejected=1 quoteMicros=${quote}`);
  });

  it('enforces the full $1.50 floor before a 2K full-frame request can dispatch', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) =>
      init?.method === 'POST' ? Response.json({}, { status: 500 }) : catalog());
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'fixture', imageSize: '2K', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(signal());
    fetcher.mockClear();
    const fullFrame = { ...request, source: regionalRequest.source, mask: null, imageService };
    await expect(adapter.imageEdit({ ...fullFrame, maxCostMicros: cap - 1 }, signal())).rejects.toMatchObject({
      kind: 'billing', dispatch: 'notSent', reason: 'allowance-insufficient',
    });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(adapter.imageEdit(fullFrame, signal())).rejects.toMatchObject({ dispatch: 'sent' });
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toMatchObject({
      generation_config: { max_output_tokens: 4096, thinking_level: 'minimal', tool_choice: 'none' }, response_format: { image_size: '2K' },
    });
    console.info('Gemini full-frame cap: reached=2 triggered=2 adversarialRejected=1');
  });

  it.each([model, 'gemini-nano-banana-3'] as const)('selects task-aware thinking_level, input ordering, and matching regional quote across all patch kinds on %s', async editModel => {
    const cases = [
      { patchKind: 'remove' as const, prompt: 'Continue the brushed metal surface.', cropOnly: true as const, expectedThinking: 'minimal' as const, expectedMaxOut: 3072, expectedOrder: 'text-first' as const },
      { patchKind: 'clean-plate' as const, prompt: 'Restore blank metal.', cropOnly: true as const, expectedThinking: 'minimal' as const, expectedMaxOut: 3072, expectedOrder: 'text-first' as const },
      { patchKind: 'surgical-repair' as const, prompt: 'broken-rail-or-silhouette', cropOnly: true as const, expectedThinking: 'medium' as const, expectedMaxOut: 3072, expectedOrder: 'image-first' as const },
      { patchKind: 'add-integrate' as const, prompt: 'a matte black recessed door handle', cropOnly: true as const, expectedThinking: 'medium' as const, expectedMaxOut: 3072, expectedOrder: 'image-first' as const },
      { patchKind: 'outpaint-frame' as const, prompt: 'Continue the studio floor.', cropOnly: false as const, expectedThinking: 'medium' as const, expectedMaxOut: 4096, expectedOrder: 'image-first' as const },
      { patchKind: 'composite-relight' as const, prompt: 'Ground the cabinet onto the concrete floor.', cropOnly: true as const, expectedThinking: 'minimal' as const, expectedMaxOut: 3072, expectedOrder: 'image-first' as const },
      { patchKind: 'paste-harmonize' as const, prompt: 'Blend the pasted patch lighting.', cropOnly: true as const, expectedThinking: 'minimal' as const, expectedMaxOut: 3072, expectedOrder: 'image-first' as const },
    ];
    const quotes = new Map<string, number>();
    let textFirstCount = 0;
    let imageFirstCount = 0;
    for (const item of cases) {
      let sentBody = null as { input: Array<{ type: string; text?: string }>; generation_config: Record<string, unknown> } | null;
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
        if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${editModel}` }] }), { status: 200 });
        sentBody = JSON.parse(String(init.body)) as typeof sentBody;
        return Response.json({}, { status: 500 });
      });
      const adapter = createGeminiFullFrameImageService({ model: editModel, apiKey: 'fixture', imageSize: '1K', maxCostMicrosPerCall: cap, fetcher });
      const imageService = await adapter.status(signal());
      let quote = 0;
      const req: GeneralImageServiceRequest = item.cropOnly
        ? { ...regionalRequest, prompt: item.prompt, patchKind: item.patchKind, imageService, quality: 'low', maxCostMicros: GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS }
        : { ...request, source: regionalRequest.source, mask: regionalRequest.mask, prompt: item.prompt, patchKind: item.patchKind, imageService, maxCostMicros: cap };
      await expect(withImageEscalationAudit(imageService, async evidence => {
        quote = evidence.quotedMicros;
        return true;
      }, () => adapter.imageEdit(req, signal()))).rejects.toMatchObject({ dispatch: 'sent' });
      // Nano Banana 3 rejects max_output_tokens; its thinking levels match 2.1's per patch kind.
      expect(sentBody?.generation_config).toEqual({
        ...(editModel === model ? { max_output_tokens: item.expectedMaxOut } : {}),
        thinking_level: item.expectedThinking,
        tool_choice: 'none',
      });
      // Single-target removal, clean-plate and harmonise crops drop the mask image (igwire); the brief names the area instead.
      const maskFree = item.cropOnly && (item.patchKind === 'remove' || item.patchKind === 'clean-plate' || item.patchKind === 'paste-harmonize');
      if (item.expectedOrder === 'text-first') {
        expect(sentBody!.input.map(p => p.type)).toEqual(maskFree ? ['text', 'text', 'image'] : ['text', 'text', 'image', 'text', 'image']);
        expect(sentBody!.input[0]!.text).toMatch(/^Edit Image 1 in place to return the /u);
        expect(sentBody!.input[1]!.text).toMatch(/^Image 1: source photograph/u);
        textFirstCount += 1;
      } else {
        expect(sentBody!.input.map(p => p.type)).toEqual(maskFree ? ['text', 'image', 'text'] : ['text', 'image', 'text', 'image', 'text']);
        expect(sentBody!.input[0]!.text).toMatch(/^Image 1: source photograph/u);
        expect(sentBody!.input.at(-1)!.text).toMatch(/^Edit Image 1 in place to return the /u);
        imageFirstCount += 1;
      }
      if (item.cropOnly) {
        const sourceHeader = sentBody!.input.find(part => part.text?.startsWith('Image 1: '))!.text!;
        const dimensions = /\((\d+)x(\d+) px\)/u.exec(sourceHeader)!;
        const textBytes = sentBody!.input.reduce((total, part) => total + Buffer.byteLength(part.text ?? ''), 0);
        const sentBound = geminiRegionalLowCostBound(editModel, Number(dimensions[1]), Number(dimensions[2]), textBytes, item.expectedThinking)!;
        // The quote is fixed before the wire is built; a mask-free call sends one image fewer, so it stays covered.
        if (maskFree) expect(quote).toBeGreaterThanOrEqual(sentBound); else expect(quote).toBe(sentBound);
        expect(quote).toBeLessThanOrEqual(GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS);
        quotes.set(item.patchKind, quote);
      }
    }
    expect(quotes.get('paste-harmonize')!).toBeLessThan(quotes.get('surgical-repair')!);
    expect(quotes.get('remove')!).toBeLessThan(quotes.get('surgical-repair')!);
    expect(quotes.get('clean-plate')!).toBeLessThan(quotes.get('surgical-repair')!);
    expect(quotes.get('composite-relight')!).toBeLessThan(quotes.get('surgical-repair')!);
    console.info(`Gemini task-aware thinking_level & order: reached=${cases.length} medium=3 minimal=4 textFirst=${textFirstCount} imageFirst=${imageFirstCount}`);
  });

  it('admits thirteen $0.15 holds under a $2.00 ledger ceiling and refuses the fourteenth', async () => {
    const reserve = async (reservedMicros: number) => {
      const ledger = createInMemoryImageReservationLedger();
      const assignmentId = 'scope-pricing';
      await ledger.checkOrCreateAssignment(assignmentId, 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger);
      const results = await Promise.all(Array.from({ length: 14 }, () =>
        runner.reserveSingle({ assignmentId, taskId: request.taskId, reservedMicros })));
      const accepted = results.filter(id => id !== null);
      expect(ledger.assignmentSnapshot(assignmentId)).toMatchObject({
        heldMicros: accepted.length * reservedMicros, settledMicros: 0, unconfirmedMicros: 0,
      });
      return accepted.length;
    };
    const full = await reserve(cap);
    const regional = await reserve(GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS);
    expect([full, regional]).toEqual([1, 13]);
    console.info(`Gemini ledger capacity: reached=28 triggered=${full + regional} adversarialRejected=${28 - full - regional}`);
  });
});

it('uses the isolated 2K identity, centered carrier and exact protected source crop', async () => {
  const width = 2400, height = 1600;
  const rgba = new Uint8Array(width * height * 4).fill(33);
  const maskBytes = new Uint8Array(rgba.length);
  maskBytes[7] = 255;
  const largeSource = { ...source, ...encodeGeneralImagePixels(width, height, rgba)! };
  const largeMask = { ...mask, ...encodeGeneralImagePixels(width, height, maskBytes)! };
  const carrier = new Uint8Array(2528 * 1696 * 4).fill(180);
  const response = jpeg.encode({ width: 2528, height: 1696, data: carrier }, 80).data.toString('base64');
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    const body = JSON.parse(String(init.body));
    expect(Buffer.byteLength(String(init.body))).toBeLessThan(50000000);
    expect(body.response_format).toEqual({ type: 'image', mime_type: 'image/jpeg', aspect_ratio: '3:2', image_size: '2K' });
    expect(body.generation_config).toEqual({ max_output_tokens: 4096, thinking_level: 'minimal', tool_choice: 'none' });
    const pngs = body.input.filter((item: { type: string }) => item.type === 'image');
    const padded = await decodePngPixels(Buffer.from(pngs[0].data, 'base64'));
    expect([padded.width, padded.height]).toEqual([2528, 1696]);
    expect(Array.from(padded.data.slice((48 * 2528 + 64) * 4, (48 * 2528 + 64) * 4 + 4))).toEqual([33, 33, 33, 33]);
    expect(Array.from(padded.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
    return output(response, { usage: capturedUsage });
  });
  const adapter = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, imageSize: '2K', fetcher });
  expect(await adapter.status(signal())).toMatchObject({ executionRevision: 'gemini-image-jpeg-2k-v3', maxCostMicrosPerCall: cap });
  const result = await adapter.imageEdit({ ...request, source: largeSource, mask: largeMask }, signal());
  expect([result.pixels.width, result.pixels.height]).toEqual([width, height]);
  const actual = decodeGeneralImagePixels(result.pixels)!;
  // A one-pixel mask gets a quarter-strength linear-light blend from the cosine feather.
  expect(Array.from(actual.slice(0, 12))).toEqual([33, 33, 33, 33, 99, 99, 99, 33, 33, 33, 33, 33]);
  const expected = Uint8Array.from(rgba); expected.set([99, 99, 99, 33], 4);
  expect(Buffer.from(actual).equals(Buffer.from(expected))).toBe(true);
  // 1,120 image tokens cannot be a 2K image, so the breakdown is refused; the parseable totals settle at the quote as actual.
  expect(result).toMatchObject({ chargedMicros: 615_648, costStatus: 'actual', reservedMicros: cap, usage: { imageOutputTokens: 1340 } });
  expect(result.measurements).toEqual({ sourceWidth: width, sourceHeight: height, carrierWidth: 2528, carrierHeight: 1696, carrierSourceX: 64, carrierSourceY: 48, carrierSourceAreaFraction: width * height / (2528 * 1696), providerOutputWidth: 2528, providerOutputHeight: 1696, transportResampled: 0, ...driftSkipped(2), carrierRegistrationChecked: 1, boundarySpillChecked: 1, outsideFeatherMaxDelta: 0, detailRestorationVersion: 3, detailSourceFraction: 0, detailCandidateFraction: 1 });
  expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
}, 20000);


it('reports exact-fit geometry with unit source-rectangle fraction', async () => {
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(image) : catalog());
  const exactSource = { ...source, ...encodeGeneralImagePixels(canvasWidth, canvasHeight, changed)! };
  const result = await service(fetcher).imageEdit({ ...request, source: exactSource, mask: null }, signal());
  expect(result.measurements).toEqual({ sourceWidth: 1024, sourceHeight: 1024, carrierWidth: 1024, carrierHeight: 1024, carrierSourceX: 0, carrierSourceY: 0, carrierSourceAreaFraction: 1, providerOutputWidth: 1024, providerOutputHeight: 1024, transportResampled: 0, ...driftSkipped(1), detailRestorationVersion: 3, detailSourceFraction: 1, detailCandidateFraction: 0 });
  expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
});

it('re-injects source texture the model softened under its edit after detail restoration', async () => {
  const size = canvasWidth, textured = new Uint8Array(size * size * 4), softened = new Uint8Array(textured.length);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const value = Math.round(128 + 30 * Math.sin(1.3 * x + 0.5 * y) + 22 * Math.sin(1.1 * y - 0.4 * x));
    textured.set([value, Math.max(0, value - 20), Math.min(255, value + 15), 255], (y * size + x) * 4);
  }
  // A recolor that also blurs the fine texture inside the central block (3x3 box, 20% darker).
  softened.set(textured);
  for (let y = 256; y < 768; y++) for (let x = 256; x < 768; x++) for (let c = 0; c < 3; c++) {
    let sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += textured[((y + dy) * size + x + dx) * 4 + c]!;
    softened[(y * size + x) * 4 + c] = Math.round(0.8 * sum / 9);
  }
  const reply = jpeg.encode({ width: size, height: size, data: softened }, 100).data.toString('base64');
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(reply) : catalog());
  const result = await service(fetcher).imageEdit({ ...request, source: { ...source, ...encodeGeneralImagePixels(size, size, textured)! }, mask: null }, signal());
  expect(result.measurements.detailGuardVersion).toBe(2);
  expect(result.measurements.detailTilesRestored).toBeGreaterThan(0);
  expect(result.measurements.detailRetainedPercentAfter).toBeGreaterThan(result.measurements.detailRetainedPercentBefore! + 10);
  expect(result.summary).toMatch(/^External image-edit candidate received\. Worker detail guard v2: .*re-injected under the edit/);
  expect(Object.keys(result.measurements).length + 4).toBeLessThanOrEqual(32);
  expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
}, 20000);

it('retains the actual receipt when a geometry-valid JPEG fails decoding', async () => {
  const corrupt = Buffer.from(image, 'base64');
  const huffman = corrupt.findIndex((byte, index) => byte === 0xff && corrupt[index + 1] === 0xc4);
  expect(huffman).toBeGreaterThan(0);
  corrupt[huffman + 1] = 0xe1;
  expect(hasExpectedGeminiJpegGeometry(corrupt, canvasWidth, canvasHeight)).toBe(true);
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(corrupt.toString('base64'), { usage: capturedUsage }) : catalog());
  await expect(service(fetcher).imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure', kind: 'invalid', dispatch: 'sent', diagnostic: { revision: diagnosticRevision, reason: 'image-decode' },
    receipt: { chargedMicros: 41_942, costStatus: 'actual', reservedMicros: cap },
  });
});

it.each([
  { ratio: '4:1', width: 1704, height: 365, carrierWidth: 2048, carrierHeight: 512, x: 172, y: 73, otherWidth: 2064, otherHeight: 512 },
  { ratio: '1:4', width: 365, height: 1704, carrierWidth: 512, carrierHeight: 2048, x: 73, y: 172, otherWidth: 512, otherHeight: 2064 },
])('uses the documented exact $ratio carrier without resampling and rejects off-table geometry', async ({ ratio, width, height, carrierWidth, carrierHeight, x, y, otherWidth, otherHeight }) => {
  const rgba = new Uint8Array(width * height * 4).fill(33);
  for (let offset = 3; offset < rgba.length; offset += 4) rgba[offset] = 99;
  const maskBytes = new Uint8Array(rgba.length);
  maskBytes[7] = 255;
  const logicalSource = { ...source, ...encodeGeneralImagePixels(width, height, rgba)! };
  const logicalMask = { ...mask, ...encodeGeneralImagePixels(width, height, maskBytes)! };
  const jpegData = jpeg.encode({ width: carrierWidth, height: carrierHeight, data: new Uint8Array(carrierWidth * carrierHeight * 4).fill(180) }, 80).data;
  expect(hasExpectedGeminiJpegGeometry(jpegData, carrierWidth, carrierHeight)).toBe(true);
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    const body = JSON.parse(String(init.body));
    expect(body.response_format).toEqual({ type: 'image', mime_type: 'image/jpeg', aspect_ratio: ratio, image_size: '1K' });
    const inputs = body.input.filter((item: { type: string }) => item.type === 'image');
    const padded = await decodePngPixels(Buffer.from(inputs[0].data, 'base64'));
    const guide = await decodePngPixels(Buffer.from(inputs[1].data, 'base64'));
    expect([padded.width, padded.height, guide.width, guide.height]).toEqual([carrierWidth, carrierHeight, carrierWidth, carrierHeight]);
    const offset = (y * carrierWidth + x) * 4;
    expect(Array.from(padded.data.slice(offset, offset + 8))).toEqual([33, 33, 33, 99, 33, 33, 33, 99]);
    expect(Array.from(padded.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(guide.data.slice(offset, offset + 8))).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    return output(jpegData.toString('base64'));
  });
  const adapter = service(fetcher);
  const result = await adapter.imageEdit({ ...request, source: logicalSource, mask: logicalMask }, signal());
  expect([result.pixels.width, result.pixels.height]).toEqual([width, height]);
  // A one-pixel mask gets a quarter-strength linear-light blend from the cosine feather.
  const expected = Uint8Array.from(rgba); expected.set([99, 99, 99, 99], 4);
  expect(Buffer.from(decodeGeneralImagePixels(result.pixels)!).equals(Buffer.from(expected))).toBe(true);
  expect(result.measurements).toEqual({ sourceWidth: width, sourceHeight: height, carrierWidth, carrierHeight, carrierSourceX: x, carrierSourceY: y, carrierSourceAreaFraction: width * height / (carrierWidth * carrierHeight), providerOutputWidth: carrierWidth, providerOutputHeight: carrierHeight, transportResampled: 0, ...driftSkipped(2), carrierRegistrationChecked: 1, boundarySpillChecked: 1, outsideFeatherMaxDelta: 0, detailRestorationVersion: 3, detailSourceFraction: 0, detailCandidateFraction: 1 });
  expect(result).toMatchObject({ chargedMicros: 598_848, costStatus: 'upper-bound' });
  expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
  const wrong = jpeg.encode({ width: otherWidth, height: otherHeight, data: new Uint8Array(otherWidth * otherHeight * 4) }, 80).data;
  expect(hasExpectedGeminiJpegGeometry(wrong, carrierWidth, carrierHeight)).toBe(false);
  const wrongFetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(wrong.toString('base64')) : catalog());
  await expect(service(wrongFetcher).imageEdit({ ...request, source: logicalSource, mask: logicalMask }, signal())).rejects.toMatchObject({ name: 'ImageServiceFailure', kind: 'invalid', dispatch: 'sent' });
});


describe('closed Gemini response diagnostics', () => {
  it.each([
    ['response-json', () => new Response('provider-private-not-json')],
    ['response-envelope', () => output(image, { model: 'private-wrong-model' })],
    ['image-count', () => output(image, { steps: [] })],
    ['image-mime', () => output(image, { steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: image }] }] })],
    ['image-encoding', () => output(image, { steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: 'not base64' }] }] })],
    ['jpeg-profile', () => output(Buffer.from('not JPEG').toString('base64'))],
  ] as const)('reports %s without raw provider content or retry', async (reason, response) => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? response() : catalog());
    const rejected = await service(fetcher).imageEdit({ ...request, mask: null }, signal()).catch((error: unknown) => error);
    expect(rejected).toMatchObject({ name: 'ImageServiceFailure', kind: reason === 'response-envelope' ? 'model-unavailable' : 'invalid', dispatch: 'sent', diagnostic: { revision: diagnosticRevision, reason } });
    expect(JSON.stringify(rejected)).not.toContain('provider-private');
    expect(JSON.stringify(rejected)).not.toContain('private-wrong-model');
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });
  it('reports validated observed dimensions and never starts decoding mismatched geometry', async () => {
    const wrong = jpeg.encode({ width: 2064, height: 512, data: new Uint8Array(2064 * 512 * 4) }, 80).data.toString('base64');
    const sourcePixels = encodeGeneralImagePixels(1704, 365, new Uint8Array(1704 * 365 * 4))!;
    const decode = vi.spyOn(jpegDecode, 'decodeGeminiJpeg');
    try {
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(wrong) : catalog());
      await expect(service(fetcher).imageEdit({ ...request, source: { ...source, ...sourcePixels }, mask: null }, signal())).rejects.toMatchObject({ name: 'ImageServiceFailure', kind: 'invalid', dispatch: 'sent', diagnostic: { revision: diagnosticRevision, reason: 'image-geometry', expectedWidth: 2048, expectedHeight: 512, observedWidth: 2064, observedHeight: 512 } });
      expect(decode).not.toHaveBeenCalled();
      expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    } finally { decode.mockRestore(); }
  });
  it('exposes closed finishReason and stepSummary when response-envelope or image-count fires without leaking provider text', async () => {
    const envelopeCases = [
      {
        label: 'incomplete MAX_TOKENS text-only reply',
        body: {
          status: 'incomplete',
          model,
          incomplete_details: { reason: 'max_tokens' },
          steps: [
            { type: 'thought', signature: 'sig' },
            { type: 'model_output', content: [{ type: 'text', text: 'Private refusal prose AIzaSySecretKey123456' }] },
          ],
          usage: { total_output_tokens: 782, total_thought_tokens: 410 },
        },
        reason: 'response-envelope',
        finishReason: 'MAX_TOKENS',
        stepSummary: 'status=incomplete;model=match;steps=2(thought:1,model_output:1[text:1]);out=782;thought_tok=410',
      },
      {
        label: 'completed text-only reply with zero images',
        body: {
          status: 'completed',
          model,
          finish_reason: 'NO_IMAGE',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Here is a text answer instead of an image.' }] }],
          usage: { total_output_tokens: 583, total_thought_tokens: 0 },
        },
        reason: 'image-count',
        finishReason: 'NO_IMAGE',
        stepSummary: 'status=completed;model=match;steps=1(model_output:1[text:1]);out=583;thought_tok=0',
      },
      {
        label: 'unknown finishReason sanitized to UNKNOWN',
        body: {
          status: 'failed',
          model: 'private-wrong-model',
          finishReason: 'AIzaSyLeakedReasonSecret123',
          steps: [{ type: 'function_call', name: 'unexpected' }],
        },
        reason: 'response-envelope',
        finishReason: 'UNKNOWN',
        stepSummary: 'status=failed;model=mismatch;steps=1(function_call:1)',
      },
    ] as const;

    for (const item of envelopeCases) {
      const fetcher = vi.fn<typeof fetch>(async (_url, init) =>
        init?.method === 'POST' ? new Response(JSON.stringify(item.body), { status: 200 }) : catalog());
      const rejected = await service(fetcher).imageEdit({ ...request, mask: null }, signal()).catch((error: unknown) => error) as ImageServiceFailure;
      expect(rejected).toMatchObject({
        name: 'ImageServiceFailure',
        kind: item.body.model === model ? 'invalid' : 'model-unavailable',
        dispatch: 'sent',
        diagnostic: {
          revision: diagnosticRevision,
          reason: item.reason,
          finishReason: item.finishReason,
          stepSummary: item.stepSummary,
        },
      });
      expect(parseGeneralImageImageResponseDiagnostic(rejected.diagnostic)).toEqual(rejected.diagnostic);
      const serialized = JSON.stringify(rejected);
      expect(serialized).not.toContain('AIzaSy');
      expect(serialized).not.toContain('Private refusal prose');
      expect(serialized).not.toContain('private-wrong-model');
    }
    expect(summarizeGeminiResponseEnvelope(null, model)).toEqual({ stepSummary: 'payload=non-object' });
  });

  it('preserves Stop when a fully read response also contains malformed JSON', async () => {
    const abort = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      abort.abort();
      return new Response('private malformed JSON');
    });
    await expect(service(fetcher).imageEdit({ ...request, mask: null }, abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('keeps interrupted and oversized reads conservative rather than claiming a closed JSON refusal', async () => {
    for (const response of [new Response(new ReadableStream({ start(controller) { controller.error(new Error('private interrupted stream')); } })), new Response(new Uint8Array(32 * 1024 * 1024 + 1))]) {
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? response : catalog());
      const rejected = await service(fetcher).imageEdit({ ...request, mask: null }, signal()).catch((error: unknown) => error);
      expect(rejected).not.toHaveProperty('diagnostic');
      expect(rejected).not.toHaveProperty('kind');
    }
  });
});

describe('Gemini drift correction on the paste-back', () => {
  const size = 240, inside = (x: number, y: number) => x >= 80 && x < 160 && y >= 80 && y < 160;
  const toLinear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  const toByte = (value: number) => { const v = Math.max(0, Math.min(1, value)); return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); };
  // Mild drift stays below detail restoration's tone threshold.
  const mild = [1.07, 0.96, 1.03];
  const drift = (bytes: Uint8Array, gains: readonly number[]) => bytes.map((value, index) => index % 4 === 3 ? 255 : toByte(gains[index % 4]! * toLinear(value / 255)));
  const rgba = new Uint8Array(size * size * 4), maskBytes = new Uint8Array(rgba.length);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    rgba.set([60 + Math.round(40 * Math.sin(x / 9) + y / 4), 90 + Math.round(30 * Math.cos(y / 11)), 120 + Math.round(x / 3), 255], (y * size + x) * 4);
    if (inside(x, y)) maskBytes[(y * size + x) * 4 + 3] = 255;
  }
  const driftSource = { ...source, ...encodeGeneralImagePixels(size, size, rgba)! }, driftMask = { ...mask, ...encodeGeneralImagePixels(size, size, maskBytes)! };
  async function edit(carrier: 'padded' | 'full-frame', gains: readonly number[], driftMode?: 'apply' | 'measure') {
    let frame: Uint8Array;
    if (carrier === 'padded') { frame = new Uint8Array(canvasWidth * canvasHeight * 4); for (let row = 0; row < size; row++) frame.set(rgba.subarray(row * size * 4, (row + 1) * size * 4), ((row + 392) * canvasWidth + 392) * 4); }
    else frame = prepareGeminiFullFrame(rgba, createGeminiFrameMapping(size, size, canvasWidth, canvasHeight)!);
    const reply = jpeg.encode({ width: canvasWidth, height: canvasHeight, data: drift(frame, gains) }, 100).data;
    const options = { model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, driftMode, fetcher: vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(reply.toString('base64')) : catalog()) };
    const adapter = carrier === 'padded' ? createGeminiImageService(options) : createExperimentalGeminiFullFrameImageService(options);
    const identity = carrier === 'padded' ? undefined : await adapter.status(signal());
    const result = await adapter.imageEdit({ ...request, source: driftSource, mask: driftMask, imageService: identity }, signal());
    // The pre-drift pipeline: inward 2 px feathered paste of the decoded carrier, detail restoration, detail guard.
    const decoded = await jpegDecode.decodeGeminiJpeg(reply, canvasWidth, canvasHeight, signal(), '1K');
    const mapped = carrier === 'padded' ? Uint8Array.from({ length: size * size * 4 }, (_, index) => decoded[((Math.floor(index / 4 / size) + 392) * canvasWidth + Math.floor(index / 4) % size + 392) * 4 + index % 4]!) : mapGeminiFullFrame(decoded, createGeminiFrameMapping(size, size, canvasWidth, canvasHeight)!);
    const unmodified = guardGenerativeDetail(rgba, restoreGenerativeDetail(rgba, pasteGeminiFullFrame(mapped, rgba, maskBytes, size, size), maskBytes, size, size).pixels, size, size).pixels;
    return { result, pixels: decodeGeneralImagePixels(result.pixels)!, unmodified };
  }
  it.each(['padded', 'full-frame'] as const)('applies ring-referenced low-frequency drift correction on the %s carrier by default and supports measure-only mode', async (carrier) => {
    const { result, pixels, unmodified } = await edit(carrier, mild);
    expect(result.measurements).toMatchObject({ driftSkipCode: 0 });
    expect(result.measurements.driftDeltaEOutsideBefore).toBeGreaterThan(1.5);
    expect(result.measurements.driftDeltaEOutsideAfter).toBeLessThan(result.measurements.driftDeltaEOutsideBefore! - 0.5);
    expect(result.measurements.driftCalibrationPixels).toBeGreaterThanOrEqual(5000);
    // Pixels outside the mask stay verbatim source.
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (!inside(x, y)) {
        const o = (y * size + x) * 4;
        expect(Array.from(pixels.subarray(o, o + 4))).toEqual(Array.from(rgba.subarray(o, o + 4)));
      }
    }
    // Best-of ranking appends four keys only while the record stays within 32.
    expect(Object.keys(result.measurements).length).toBeLessThanOrEqual(28);
    expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);

    // Explicit measure mode leaves the paste-back byte-identical to pre-drift.
    const measured = await edit(carrier, mild, 'measure');
    expect(measured.result.measurements).toMatchObject({ driftSkipCode: 4 });
    expect(Buffer.from(measured.pixels).equals(Buffer.from(unmodified))).toBe(true);
  }, 20000);
});

it('refuses an insufficient computed image allowance before any provider request', async () => {
  const fetcher = vi.fn<typeof fetch>();
  await expect(service(fetcher).imageEdit({ ...request, maxCostMicros: 795_455 }, signal())).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
  expect(fetcher).not.toHaveBeenCalled();
});

it('drains an already-sent Gemini call after Stop to read usage, settles receipt, and discards pixels without decoding', async () => {
  let resolveFetch!: (response: Response) => void;
  let fetchStarted!: () => void;
  const started = new Promise<void>(resolve => { fetchStarted = resolve; });
  const decode = vi.spyOn(jpegDecode, 'decodeGeminiJpeg');
  const abort = new AbortController();
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    fetchStarted();
    return new Promise<Response>(resolve => { resolveFetch = resolve; });
  });
  try {
    const adapter = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const pending = adapter.imageEdit({ ...request, mask: null }, abort.signal);
    await started;
    abort.abort();
    const reply = output(Buffer.from('not-even-decoded').toString('base64'), { usage: capturedUsage });
    resolveFetch(reply);
    await expect(pending).rejects.toMatchObject({
      name: 'ImageServiceFailure',
      dispatch: 'sent',
      receipt: {
        chargedMicros: 41_942,
        costStatus: 'actual',
        reservedMicros: cap,
      },
    });
    expect(decode).not.toHaveBeenCalled();
  } finally {
    decode.mockRestore();
  }
});

it('settles usage carried on a Gemini HTTP 500 error reply both normally and after Stop', async () => {
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return new Response(JSON.stringify({ model, error: { code: 500, message: 'internal error' }, usage: capturedUsage }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  });
  const adapter = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
  await expect(adapter.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure',
    kind: 'unknown',
    dispatch: 'sent',
    receipt: {
      chargedMicros: 41_942,
      costStatus: 'actual',
      reservedMicros: cap,
    },
  });
});

it('does not abort an already-sent Gemini fetch on Stop, letting a 25s or 2m late reply settle; only the provider request timeout ends it as unknown', async () => {
  vi.useFakeTimers();
  try {
    let fetchStarted!: () => void;
    const started = new Promise<void>(resolve => { fetchStarted = resolve; });
    let resolveFetch!: (response: Response) => void;
    let upstreamAborted = false;
    const abort = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      fetchStarted();
      return new Promise<Response>((resolve, reject) => {
        resolveFetch = resolve;
        init.signal?.addEventListener('abort', () => {
          upstreamAborted = true;
          reject(new DOMException('aborted', 'AbortError'));
        }, { once: true });
      });
    });
    const adapter = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, requestTimeoutMs: 180_000 });
    const pending = adapter.imageEdit({ ...request, mask: null }, abort.signal);
    const settled = pending.catch((error: unknown) => error);
    await started;
    abort.abort();
    // 25 seconds after Stop: upstream fetch is STILL alive (never killed by a 20s timer).
    await vi.advanceTimersByTimeAsync(25_000);
    expect(upstreamAborted).toBe(false);
    // 2 minutes after Stop: upstream reply arrives and settles at actual usage.
    await vi.advanceTimersByTimeAsync(95_000);
    expect(upstreamAborted).toBe(false);
    resolveFetch(output(Buffer.from('ignored').toString('base64'), { usage: capturedUsage }));
    expect(await settled).toMatchObject({
      name: 'ImageServiceFailure',
      dispatch: 'sent',
      receipt: { chargedMicros: 41_942, costStatus: 'actual', reservedMicros: cap },
    });
  } finally {
    vi.useRealTimers();
  }
});

it('reports dispatch unknown (unconfirmed) without cancel-timeout release when the provider request timeout fires with no reply', async () => {
  let fetchStarted!: () => void;
  const started = new Promise<void>(resolve => { fetchStarted = resolve; });
  let upstreamAborted = false;
  const abort = new AbortController();
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    fetchStarted();
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        upstreamAborted = true;
        reject(new DOMException('aborted', 'AbortError'));
      }, { once: true });
    });
  });
  const adapter = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, requestTimeoutMs: 40 });
  const pending = adapter.imageEdit({ ...request, mask: null }, abort.signal);
  await started;
  abort.abort();
  const err = await pending.catch((error: unknown) => error);
  expect(err).toMatchObject({
    name: 'ImageServiceFailure',
    dispatch: 'unknown',
  });
  expect(err).not.toMatchObject({ reason: 'cancel-timeout' });
  expect(upstreamAborted).toBe(true);
});

it.each([
  [{ code: 'quota_exceeded' }, true],
  [{ code: 'rate_limit_exceeded', status: 'RESOURCE_EXHAUSTED' }, false],
  [{ code: 429, status: 'RESOURCE_EXHAUSTED' }, true],
  [{ code: 429, status: 'UNAVAILABLE' }, false],
])('distinguishes Gemini HTTP 429 response %j', async (error, quota) => {
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST'
    ? Response.json({ error }, { status: 429 })
    : catalog());
  const adapter = createGeminiImageService({ model, apiKey: 'fixture-key', maxCostMicrosPerCall: cap, fetcher });
  const failure = await adapter.imageEdit({ ...request, mask: null }, signal()).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ImageServiceFailure);
  expect(isImageQuotaRefusal(failure as ImageServiceFailure)).toBe(quota);
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

it('classifies a documented Gemini generation block even without a prose explanation', async () => {
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST'
    ? Response.json({ error: { code: 'content_blocked', message: 'Blocked.' } }, { status: 400 })
    : catalog());
  const adapter = createGeminiImageService({ model, apiKey: 'fixture-key', maxCostMicrosPerCall: cap, fetcher });
  await expect(adapter.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    kind: 'content', dispatch: 'sent', receipt: { chargedMicros: 0, usageStatus: 'not-billed-provider-docs' },
  });
});

it('Ruling 7: settles Gemini no-usage failures honestly ($0 on 400/5xx per docs, published 1-image price on no-image errors, full quote when an image was returned or body is unparseable)', async () => {
  const expectedBound = geminiImageCostBound(model, '1K')!;
  const expected1KPrice = geminiImagePublishedPrice(model, '1K')!;
  const expected2KPrice = geminiImagePublishedPrice(model, '2K')!;
  expect(expectedBound).toBeLessThan(cap);
  expect(expected1KPrice).toBe(33_600);
  expect(expected2KPrice).toBe(50_400);

  // Case 1: HTTP 500 without usage -> $0 not billed (provider documentation: https://ai.google.dev/gemini-api/docs/billing)
  const fetcher500 = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return new Response(JSON.stringify({ model, error: { code: 500, message: 'internal error' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  });
  const adapter500 = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher: fetcher500 });
  await expect(adapter500.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure',
    kind: 'unknown',
    dispatch: 'sent',
    receipt: {
      chargedMicros: 0,
      costStatus: 'reported',
      reservedMicros: cap,
      usageStatus: 'not-billed-provider-docs',
    },
  });

  // Case 2: HTTP 200 error/empty envelope without usage and NO image -> published single-image price at requested size (estimated)
  const fetcherInvalid200 = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return new Response(JSON.stringify({ model, status: 'completed', steps: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const adapterInvalid200 = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher: fetcherInvalid200 });
  await expect(adapterInvalid200.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure',
    kind: 'invalid',
    dispatch: 'sent',
    receipt: {
      chargedMicros: expected1KPrice,
      costStatus: 'upper-bound',
      reservedMicros: cap,
      usageStatus: 'estimated-failed-no-image',
    },
  });

  // Case 2b: 2K HTTP 200 failed status with no image and no usage -> published 2K single-image price ($0.0504, estimated)
  const fetcherFailed2K = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return new Response(JSON.stringify({ model, status: 'failed', steps: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const adapterFailed2K = createGeminiImageService({ model, apiKey: 'local-test-key', imageSize: '2K', maxCostMicrosPerCall: cap, fetcher: fetcherFailed2K });
  await expect(adapterFailed2K.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure',
    kind: 'invalid',
    dispatch: 'sent',
    receipt: {
      chargedMicros: expected2KPrice,
      costStatus: 'upper-bound',
      reservedMicros: cap,
      usageStatus: 'estimated-failed-no-image',
    },
  });

  // Case 3: Invalid JSON on HTTP 200 without usage (cannot prove no image was generated) -> keeps full upper-bound quote
  const fetcherBadJson = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return new Response('{not valid json', { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const adapterBadJson = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher: fetcherBadJson });
  await expect(adapterBadJson.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure',
    kind: 'invalid',
    dispatch: 'sent',
    receipt: {
      chargedMicros: expectedBound,
      costStatus: 'upper-bound',
      reservedMicros: cap,
    },
  });

  // Case 4: HTTP 200 that returned an image (wrong JPEG/mime) with NO usage -> keeps full upper-bound quote (never under-counts!)
  const fetcherImageNoUsage = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return new Response(JSON.stringify({
      model,
      status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: 'AAAA' }] }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const adapterImageNoUsage = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher: fetcherImageNoUsage });
  await expect(adapterImageNoUsage.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure',
    kind: 'invalid',
    dispatch: 'sent',
    receipt: {
      chargedMicros: expectedBound,
      costStatus: 'upper-bound',
      reservedMicros: cap,
    },
  });
});

it('settles the $0.041942 parsed usage receipt ($0 unconfirmed) when Stop arrives during JPEG decoding or decoding fails', async () => {
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return output(image, { usage: capturedUsage });
  });

  // Case 1: Stop arrives while decodeGeminiJpeg is running -> $0.041942 settled, $0 unconfirmed.
  let decodeStarted!: () => void;
  const started = new Promise<void>(resolve => { decodeStarted = resolve; });
  const decodeSpy = vi.spyOn(jpegDecode, 'decodeGeminiJpeg').mockImplementationOnce(async (_bytes, _w, _h, decodeSignal) => {
    decodeStarted();
    return await new Promise<Uint8Array>((_resolve, reject) => {
      const onAbort = () => reject(new DOMException('Request cancelled.', 'AbortError'));
      if (decodeSignal.aborted) { onAbort(); return; }
      decodeSignal.addEventListener('abort', onAbort, { once: true });
    });
  });

  try {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-decode-stop', 2_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);
    const reservationId = (await runner.reserveSingle({ assignmentId: 'asg-decode-stop', taskId: 'task-1', reservedMicros: cap }))!;
    const adapter = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const abort = new AbortController();

    const pending = runner.dispatchReserved({
      reservationId,
      assignmentId: 'asg-decode-stop',
      reservedMicros: cap,
      signal: abort.signal,
      dispatch: adapterSignal => adapter.imageEdit({ ...request, mask: null }, adapterSignal),
    });

    await started;
    abort.abort();

    const outcome = await pending;
    expect(outcome.kind).toBe('failed-settled');
    if (outcome.kind === 'failed-settled') {
      expect(outcome.receipt).toMatchObject({
        chargedMicros: 41_942,
        costStatus: 'actual',
        reservedMicros: cap,
      });
      expect(getAdapterSettlementEvidence(outcome.failure)?.reportedUsage?.chargedMicros).toBe(41_942);
    }
    const snap = ledger.assignmentSnapshot('asg-decode-stop')!;
    expect(snap.settledMicros).toBe(41_942);
    expect(snap.unconfirmedMicros).toBe(0);
    expect(snap.heldMicros).toBe(0);
    expect(snap.remainingMicros).toBe(2_000_000 - 41_942);
  } finally {
    decodeSpy.mockRestore();
  }

  // Case 2: decodeGeminiJpeg fails locally (e.g. decoder timeout / exit without receipt) -> $0.041942 still settled, $0 unconfirmed.
  const failDecodeSpy = vi.spyOn(jpegDecode, 'decodeGeminiJpeg').mockRejectedValueOnce(
    new ImageServiceFailure('unknown', 'sent', 'Gemini JPEG decode timed out.'),
  );
  try {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-decode-fail', 2_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);
    const reservationId = (await runner.reserveSingle({ assignmentId: 'asg-decode-fail', taskId: 'task-2', reservedMicros: cap }))!;
    const adapter = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });

    const outcome = await runner.dispatchReserved({
      reservationId,
      assignmentId: 'asg-decode-fail',
      reservedMicros: cap,
      signal: signal(),
      dispatch: adapterSignal => adapter.imageEdit({ ...request, mask: null }, adapterSignal),
    });

    expect(outcome.kind).toBe('failed-settled');
    if (outcome.kind === 'failed-settled') {
      expect(outcome.receipt).toMatchObject({
        chargedMicros: 41_942,
        costStatus: 'actual',
        reservedMicros: cap,
      });
    }
    const snap = ledger.assignmentSnapshot('asg-decode-fail')!;
    expect(snap.settledMicros).toBe(41_942);
    expect(snap.unconfirmedMicros).toBe(0);
    expect(snap.heldMicros).toBe(0);
  } finally {
    failDecodeSpy.mockRestore();
  }
});

it('records bounded, sanitized upstream reason (HTTP status, finishReason, blockReason, <=200-char message) on not-billed failures without leaking credentials or image bytes', async () => {
  const secretKey = 'AIzaSyFakeSecretKey1234567890';
  const jpegBase64 = `/9j/${'A'.repeat(120)}`;
  const longMessage = `Request rejected for x-goog-api-key=${secretKey} Bearer tok_1234567890abcdef inline data:image/jpeg;base64,${jpegBase64} raw=${jpegBase64} because the prompt matched CUSTOM watermark policy. ${'extra detail '.repeat(30)}`;

  // Recorded HTTP 400 fixture with finishReason "CUSTOM", promptFeedback blockReason, and sensitive payload in error.message.
  const fetcher400Custom = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return new Response(JSON.stringify({
      model,
      finishReason: 'CUSTOM',
      promptFeedback: { blockReason: 'IMAGE_SAFETY' },
      error: { code: 400, status: 'INVALID_ARGUMENT', message: longMessage },
    }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  });

  const ledger = createInMemoryImageReservationLedger();
  await ledger.checkOrCreateAssignment('asg-not-billed-reason', 3_000_000);
  const runner = createPaidImageCallRunner(() => ledger, 5_000);
  const reservationId = (await runner.reserveSingle({ assignmentId: 'asg-not-billed-reason', taskId: 'task-t4', reservedMicros: cap }))!;
  const adapter = createGeminiImageService({ model, apiKey: secretKey, maxCostMicrosPerCall: cap, fetcher: fetcher400Custom });

  const outcome = await runner.dispatchReserved({
    reservationId,
    assignmentId: 'asg-not-billed-reason',
    reservedMicros: cap,
    signal: signal(),
    dispatch: adapterSignal => adapter.imageEdit({ ...request, mask: null }, adapterSignal),
  });

  expect(outcome.kind).toBe('failed-settled');
  if (outcome.kind === 'failed-settled') {
    expect(outcome.receipt).toMatchObject({
      chargedMicros: 0,
      costStatus: 'reported',
      reservedMicros: cap,
      usageStatus: 'not-billed-provider-docs',
      upstreamFailure: {
        httpStatus: 400,
        finishReason: 'CUSTOM',
        blockReason: 'IMAGE_SAFETY',
      },
    });
    const recordedMsg = outcome.receipt.upstreamFailure?.message ?? '';
    expect(recordedMsg.length).toBeGreaterThan(0);
    expect(recordedMsg.length).toBeLessThanOrEqual(200);
    expect(recordedMsg).not.toContain(secretKey);
    expect(recordedMsg).not.toContain('tok_1234567890abcdef');
    expect(recordedMsg).not.toContain(jpegBase64);
    expect(recordedMsg).not.toContain('data:image/');
  }

  // Persisted ledger call entry retains the exact sanitized upstreamFailure across ledger syncs.
  const snap = ledger.assignmentSnapshot('asg-not-billed-reason')!;
  expect(snap.settledMicros).toBe(0);
  expect(snap.calls[0]?.upstreamFailure).toMatchObject({
    httpStatus: 400,
    finishReason: 'CUSTOM',
    blockReason: 'IMAGE_SAFETY',
  });
  expect(JSON.stringify(snap.calls[0])).not.toContain(secretKey);
  expect(JSON.stringify(snap.calls[0])).not.toContain(jpegBase64);

  // Recorded HTTP 503 fixture with candidate-level finishReason and safetyRatings blocked category.
  const fetcher503Safety = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return new Response(JSON.stringify({
      candidates: [{
        finishReason: 'CUSTOM',
        finishMessage: 'Generation blocked by custom safety filter.',
        safetyRatings: [{ category: 'HARM_CATEGORY_DANGEROUS_CONTENT', blocked: true }],
      }],
    }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  });
  const adapter503 = createGeminiImageService({ model, apiKey: secretKey, maxCostMicrosPerCall: cap, fetcher: fetcher503Safety });
  await expect(adapter503.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure',
    receipt: {
      chargedMicros: 0,
      costStatus: 'reported',
      usageStatus: 'not-billed-provider-docs',
      upstreamFailure: {
        httpStatus: 503,
        finishReason: 'CUSTOM',
        blockReason: 'HARM_CATEGORY_DANGEROUS_CONTENT',
        message: 'Generation blocked by custom safety filter.',
      },
    },
  });

  // Recorded HTTP 400 Interactions image_safety error surfaces error.code as blockReason and classifies as content.
  const fetcher400ImageSafety = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return new Response(JSON.stringify({
      error: {
        code: 'image_safety',
        message: 'Image generation blocked due to safety violations. Please modify your input and retry.',
      },
    }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  });
  const adapter400 = createGeminiImageService({ model, apiKey: secretKey, maxCostMicrosPerCall: cap, fetcher: fetcher400ImageSafety });
  await expect(adapter400.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure',
    kind: 'content',
    receipt: {
      chargedMicros: 0,
      costStatus: 'reported',
      usageStatus: 'not-billed-provider-docs',
      upstreamFailure: {
        httpStatus: 400,
        blockReason: 'image_safety',
        message: 'Image generation blocked due to safety violations. Please modify your input and retry.',
      },
    },
  });
});

it('books reported usage on Ask cropOnly HTTP 200 no-image replies and keeps the upper-bound quote (never $0) when usage is missing or malformed', async () => {
  const width = 960, height = 720;
  const photo = new Uint8Array(width * height * 4).fill(200);
  const coverage = new Uint8Array(photo.length);
  for (let y = 324; y < 396; y++) coverage.fill(255, (y * width + 440) * 4, (y * width + 520) * 4);
  const cropBase = {
    ...request,
    source: { ...source, ...encodeGeneralImagePixels(width, height, photo)! },
    mask: { ...mask, ...encodeGeneralImagePixels(width, height, coverage)! },
    cropOnly: true as const,
    quality: 'low' as const,
    maxCostMicros: 150_000,
  };

  const runCropOnlyCase = async (assignmentId: string, body: string | object) => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: 500_000, fetcher });
    const imageService = await adapter.status(signal());
    let quote = 0;
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment(assignmentId, 500_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);
    const reservationId = (await runner.reserveSingle({ assignmentId, taskId: 'task-crop', reservedMicros: 150_000 }))!;
    const outcome = await withImageEscalationAudit(imageService, async evidence => {
      quote = evidence.quotedMicros;
      return true;
    }, () => runner.dispatchReserved({
      reservationId,
      assignmentId,
      reservedMicros: 150_000,
      signal: signal(),
      dispatch: adapterSignal => adapter.imageEdit({ ...cropBase, imageService }, adapterSignal),
    }));
    const snap = ledger.assignmentSnapshot(assignmentId)!;
    return { outcome, snap, quote };
  };

  // 1. cropOnly empty reply with valid usage + text breakdown -> books 12,140 micros (NOT $0).
  const textBreakdown = await runCropOnlyCase('asg-crop-noimg-text', {
    model,
    status: 'completed',
    steps: [{ type: 'model_output', content: [{ type: 'text', text: 'No image generated.' }] }],
    usage: {
      total_tokens: 4465,
      total_input_tokens: 3558,
      initial_input_tokens: 3558,
      total_output_tokens: 907,
      total_thought_tokens: 0,
      total_cached_tokens: 0,
      total_tool_use_tokens: 0,
      input_tokens_by_modality: [{ modality: 'image', tokens: 3360 }, { modality: 'text', tokens: 198 }],
      output_tokens_by_modality: [{ modality: 'text', tokens: 907 }],
    },
  });
  expect(textBreakdown.outcome.kind).toBe('failed-settled');
  if (textBreakdown.outcome.kind === 'failed-settled') {
    expect(textBreakdown.outcome.receipt).toMatchObject({
      chargedMicros: 12_140,
      costStatus: 'actual',
      usage: { textInputTokens: 198, imageInputTokens: 3360, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 0 },
    });
    expect(textBreakdown.outcome.estimated).toBe(false);
    expect(textBreakdown.outcome.invalidUsageFlag).toBeFalsy();
  }
  expect(textBreakdown.snap.settledMicros).toBe(12_140);

  // 2. cropOnly empty reply with valid usage & no output breakdown -> books 32,547 micros (NOT $0).
  const unclassified = await runCropOnlyCase('asg-crop-noimg-unclassified', {
    model,
    status: 'completed',
    steps: [],
    usage: {
      total_tokens: 4465,
      total_input_tokens: 3558,
      initial_input_tokens: 3558,
      total_output_tokens: 907,
      total_thought_tokens: 0,
      total_cached_tokens: 0,
      total_tool_use_tokens: 0,
    },
  });
  expect(unclassified.outcome.kind).toBe('failed-settled');
  if (unclassified.outcome.kind === 'failed-settled') {
    expect(unclassified.outcome.receipt).toMatchObject({
      chargedMicros: 32_547,
      costStatus: 'actual',
    });
    expect(unclassified.outcome.estimated).toBe(false);
  }
  expect(unclassified.snap.settledMicros).toBe(32_547);

  // 3. cropOnly empty reply with malformed usage -> books upper-bound quote (NEVER $0), invalidUsageFlag: true.
  const malformed = await runCropOnlyCase('asg-crop-noimg-malformed', {
    model,
    status: 'completed',
    steps: [],
    usage: { total_output_tokens: 907, total_tool_use_tokens: 1 },
  });
  expect(malformed.quote).toBeGreaterThan(100_000);
  expect(malformed.outcome.kind).toBe('failed-settled');
  if (malformed.outcome.kind === 'failed-settled') {
    expect(malformed.outcome.receipt).toMatchObject({
      chargedMicros: malformed.quote,
      costStatus: 'upper-bound',
    });
    expect(malformed.outcome.estimated).toBe(true);
    expect(malformed.outcome.invalidUsageFlag).toBe(true);
  }
  expect(malformed.snap.settledMicros).toBe(malformed.quote);

  // 4. cropOnly empty reply with missing usage -> books upper-bound quote (NEVER $0).
  const missing = await runCropOnlyCase('asg-crop-noimg-missing', {
    model,
    status: 'completed',
    steps: [],
  });
  expect(missing.outcome.kind).toBe('failed-settled');
  if (missing.outcome.kind === 'failed-settled') {
    expect(missing.outcome.receipt).toMatchObject({
      chargedMicros: missing.quote,
      costStatus: 'upper-bound',
    });
    expect(missing.outcome.estimated).toBe(true);
  }
  expect(missing.snap.settledMicros).toBe(missing.quote);

  // 5. cropOnly HTTP 200 with invalid JSON -> books upper-bound quote (NEVER $0).
  const badJson = await runCropOnlyCase('asg-crop-noimg-badjson', '{not valid json');
  expect(badJson.outcome.kind).toBe('failed-settled');
  if (badJson.outcome.kind === 'failed-settled') {
    expect(badJson.outcome.receipt).toMatchObject({
      chargedMicros: badJson.quote,
      costStatus: 'upper-bound',
    });
  }
  expect(badJson.snap.settledMicros).toBe(badJson.quote);

  // 6. Non-cropOnly HTTP 200 empty reply with valid usage also settles at reported no-image cost instead of invalidUsage upper bound.
  const fetcherFull = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    return Response.json({
      model,
      status: 'completed',
      steps: [],
      usage: {
        total_tokens: 4465,
        total_input_tokens: 3558,
        initial_input_tokens: 3558,
        total_output_tokens: 907,
        total_thought_tokens: 0,
        total_cached_tokens: 0,
        total_tool_use_tokens: 0,
        output_tokens_by_modality: [{ modality: 'text', tokens: 907 }],
      },
    }, { status: 200 });
  });
  const adapterFull = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher: fetcherFull });
  await expect(adapterFull.imageEdit({ ...request, mask: null }, signal())).rejects.toMatchObject({
    name: 'ImageServiceFailure',
    kind: 'invalid',
    dispatch: 'sent',
    receipt: {
      chargedMicros: 12_140,
      costStatus: 'actual',
      reservedMicros: cap,
    },
  });
});
