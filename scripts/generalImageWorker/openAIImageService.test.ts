import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { planGeneralImageExpansion } from '@/lib/automation/generalImage/framing';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageServiceRequest,
  type GeneralImageModelRequest,
} from '@/lib/automation/generalImage/types';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { imageServiceSupportsApprovedReferences } from '@/lib/automation/generalImage/approvedReferences';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import * as computePool from './computePool';
import { createOpenAIImageService } from './openAIImageService';
import { ImageServiceFailure, isImageQuotaRefusal } from './imageServiceFailure';
import { createPaidImageCallRunner } from './paidImageCall';
import recorded from './__fixtures__/openai-images/edits.json';
import { evaluateGeneralImageMinimumVisibleChange } from './modelContract';

const hold = 500_000;
const pricingBasis = 'OpenAI Images v1 gpt-image-2.6-sunburst Standard USD per million tokens: $5 text input, $8 image input, $30 image output';
const signal = new AbortController().signal;

function asset(id: string, role: GeneralImageAsset['role'], bytes: number[]): GeneralImageAsset {
  return { id, role, name: id, ...encodeGeneralImagePixels(2, 1, Uint8Array.from(bytes))! };
}

const source = asset('source', 'source', [12, 21, 43, 255, 48, 49, 50, 255]);
const mask = asset('mask', 'mask', [0, 0, 0, 255, 0, 0, 0, 0]);
const request: GeneralImageServiceRequest = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'openai-edit',
  intentEpoch: 0,
  source,
  mask,
  prompt: 'Change the color of the first pixel.',
  maxCostMicros: hold,
};
const references = [
  { asset: asset('color', 'reference', [50, 70, 150, 255, 50, 70, 150, 255]), purpose: 'Match the target color.', disclosed: true as const },
  { asset: asset('texture', 'reference', [23, 25, 73, 255, 23, 25, 73, 255]), purpose: 'Match the surface finish.', disclosed: true as const },
];
const digests = references.map(({ asset }) => createHash('sha256').update(decodeGeneralImagePixels(asset)!).digest('hex'));

function setup(fetcher: typeof fetch) {
  return createOpenAIImageService({ apiKey: 'fixture-key', allowApprovedReferences: true, maxCostMicrosPerCall: hold, fetcher });
}

async function fixtureResponse(form: FormData, editCarrier = false) {
  const upload = form.getAll('image[]')[0] as File;
  const uploaded = await decodePngPixels(new Uint8Array(await upload.arrayBuffer()));
  const candidate = uploaded.data.slice();
  if (editCarrier) {
    const center = (511 * uploaded.width + 511) * 4;
    candidate.set([150, 60, 25, 255, 201, 202, 203, 255], center);
  }
  const b64 = Buffer.from(encodeRgba8Png({ ...uploaded, data: candidate })).toString('base64');
  return { uploaded, response: Response.json({ data: [{ b64_json: b64 }], usage: recorded.usage }) };
}

describe('standalone OpenAI Images v1 service', () => {
  it.each(['gpt-image-2.5-sunburst', 'gpt-image-2.6-sunburst'])('requests an opaque carrier with unchanged pricing for %s', async model => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const form = init!.body as FormData;
      expect(Object.fromEntries([...form.entries()].filter(([key]) => !['image[]', 'mask'].includes(key)))).toEqual({
        model, prompt: 'The photo occupies x=511, y=511, width=2, height=1 in this edge-extended canvas. Keep that exact frame and every object position. Return a full-bleed photograph, never a border, transparency grid, letterbox or inset. Do not zoom, crop, rotate, or reframe. Apply this edit: Change the color of the first pixel.',
        n: '1', output_format: 'png', background: 'opaque', size: '1024x1024', quality: 'high',
      });
      const { response } = await fixtureResponse(form);
      const { data } = await response.json() as { data: unknown };
      return Response.json({ data });
    });
    const service = createOpenAIImageService({ apiKey: 'fixture', model, maxCostMicrosPerCall: hold, fetcher });
    const result = await service.imageEdit(request, signal);
    expect(result.chargedMicros).toBe(74_097);
    expect(result.costStatus).toBe('upper-bound');
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('admits the right extension of a 12 MP portrait through OpenAI raster preparation', async () => {
    const working = { width: 1448, height: 1930 };
    const oldOutput = { width: 1860, height: 2254 };
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const form = init?.body as FormData;
      const [, height] = String(form.get('size')).split('x').map(Number);
      expect(height).toBeLessThanOrEqual(2160);
      return Response.json({ error: { code: 'rate_limit_exceeded' } }, { status: 429 });
    });
    const check = (output: typeof working) => {
      const bytes = new Uint8Array(output.width * output.height * 4).fill(255);
      const alpha = new Uint8Array(bytes.length);
      for (let y = 0; y < output.height; y++) alpha.fill(255, (y * output.width + working.width) * 4, (y + 1) * output.width * 4);
      return setup(fetcher).imageEdit({
        ...request, prompt: 'Continue the photographed scene on the right.',
        source: { ...source, ...encodeGeneralImagePixels(output.width, output.height, bytes)! },
        mask: { ...mask, ...encodeGeneralImagePixels(output.width, output.height, alpha)! },
      }, signal);
    };
    await expect(check(oldOutput)).rejects.toMatchObject({ reason: 'invalid-input', dispatch: 'notSent' });
    expect(fetcher).not.toHaveBeenCalled();
    const planned = planGeneralImageExpansion(working, { width: 3000, height: 4000 }, { left: 0, top: 0, right: 300, bottom: 0 })!;
    await expect(check(planned.output)).rejects.toMatchObject({ kind: 'rate', dispatch: 'sent' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('lets a queued worker cancellation win after raster preparation and before the POST', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({}, { status: 500 }));
    const run = computePool.runWorkerRaster;
    const raster = vi.spyOn(computePool, 'runWorkerRaster').mockImplementationOnce(async (signal, operation) => {
      const result = await run(signal, operation);
      setImmediate(() => controller.abort());
      return result;
    });
    try {
      await expect(setup(fetcher).imageEdit(request, controller.signal)).rejects.toMatchObject({ dispatch: 'notSent' });
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      raster.mockRestore();
    }
  });

  it.each([
    ['insufficient_quota', 'rate', true],
    ['organization_usage_limit_exceeded', 'rate', true],
    ['credit_balance_exhausted', 'billing', false],
    ['project_spend_limit_exceeded', 'billing', false],
    ['rate_limit_exceeded', 'rate', false],
  ])('distinguishes OpenAI HTTP 429 code %s', async (code, kind, quota) => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ error: { code } }, { status: 429 }));
    const failure = await setup(fetcher).imageEdit(request, signal).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ImageServiceFailure);
    expect(failure).toMatchObject({ kind, dispatch: 'sent' });
    expect(isImageQuotaRefusal(failure as ImageServiceFailure)).toBe(quota);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('sends the source first, the transparent edit mask separately, and the approved references in disclosed order', async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe('https://api.openai.com/v1/images/edits');
      expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
      expect(init?.headers).toEqual({ Authorization: 'Bearer fixture-key' });
      expect(init?.body).toBeInstanceOf(FormData);
      const form = init?.body as FormData;
      const { imageNames, maskName, ...fields } = recorded.request;
      for (const [name, value] of Object.entries(fields)) expect(form.get(name)).toBe(value);
      const images = form.getAll('image[]') as File[];
      expect(images.map(image => image.name)).toEqual(imageNames);
      for (const [index, reference] of references.entries()) {
        const png = await decodePngPixels(new Uint8Array(await images[index + 1]!.arrayBuffer()));
        expect(png.data).toEqual(decodeGeneralImagePixels(reference.asset));
        expect(String(form.get('prompt'))).toContain(`Image ${index + 2} is a read-only reference for this purpose only: ${reference.purpose}`);
      }
      const maskFile = form.get('mask') as File;
      expect(maskFile.name).toBe(maskName);
      const uploadedMask = await decodePngPixels(new Uint8Array(await maskFile.arrayBuffer()));
      const { uploaded, response } = await fixtureResponse(form, true);
      const center = (511 * uploaded.width + 511) * 4;
      expect(uploaded.data.subarray(center, center + 8)).toEqual(decodeGeneralImagePixels(source));
      expect(uploadedMask.data[center + 3]).toBe(0);
      expect(uploadedMask.data[center + 7]).toBe(255);
      return response;
    });
    const service = setup(fetcher);
    expect(imageServiceSupportsApprovedReferences(await service.status(signal))).toBe(true);
    const result = await service.imageEdit({ ...request, approvedReferences: references, approvedReferenceDigests: digests }, signal);
    expect(result.pixels).toMatchObject({ width: 2, height: 1 });
    expect(decodeGeneralImagePixels(result.pixels)).toEqual(Uint8Array.from([79, 35, 39, 255, 48, 49, 50, 255]));
    expect(parseGeneralImageServiceResult(result)?.pricingBasis).toBe(pricingBasis);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('refuses a crop-only call before transport when the photo cannot provide enough crop context', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(setup(fetcher).imageEdit({ ...request, cropOnly: true, quality: 'low' }, signal))
      .rejects.toMatchObject({ dispatch: 'notSent', reason: 'local-mask-required' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('prices explicit low quality below high while preserving the per-call ceiling', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const form = init?.body as FormData;
      expect(form.get('quality')).toBe('low');
      return (await fixtureResponse(form)).response;
    });
    const service = createOpenAIImageService({ apiKey: 'fixture-key', maxCostMicrosPerCall: 55_000, fetcher });
    await expect(service.imageEdit({ ...request, maxCostMicros: 55_000, quality: 'high' }, signal))
      .rejects.toMatchObject({ dispatch: 'notSent', reason: 'allowance-insufficient' });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(service.imageEdit({ ...request, maxCostMicros: 55_000, quality: 'low' }, signal)).resolves.toMatchObject({
      reservedMicros: 55_000,
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('settles no speculative charge on low quality moderation refusals under a quarter-dollar cap', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      expect((init?.body as FormData).get('quality')).toBe('low');
      return Response.json({ error: { code: 'moderation_blocked' } }, { status: 400 });
    });
    const ledger = createInMemoryImageReservationLedger();
    const capped = { ...request, quality: 'low' as const, maxCostMicros: 250_000 };
    const assignmentId = 'low-edit';
    await ledger.checkOrCreateAssignment(assignmentId, capped.maxCostMicros);
    const runner = createPaidImageCallRunner(() => ledger);
    const reservationId = await runner.reserveSingle({ assignmentId, taskId: request.taskId, reservedMicros: capped.maxCostMicros });
    const outcome = await runner.dispatchReserved({ assignmentId, reservationId: reservationId!, reservedMicros: capped.maxCostMicros, signal,
      dispatch: adapterSignal => setup(fetcher).imageEdit(capped, adapterSignal) });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(outcome).toMatchObject({ kind: 'failed-settled', receipt: { chargedMicros: 0, disclosure: { scope: 'full-frame', referenceCount: 0 } } });
    expect(ledger.assignmentSnapshot(assignmentId)).toMatchObject({ settledMicros: 0, heldMicros: 0 });
  });

  it('releases the hold for malformed provider pixels without usage', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: [{ b64_json: 'not a PNG' }] }));
    await expect(setup(fetcher).imageEdit({ ...request, quality: 'low' }, signal)).rejects.toMatchObject({
      dispatch: 'sent', receipt: { chargedMicros: 0, usageStatus: 'no-charge-reported' },
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('keeps the reservation estimate if a completed provider image arrives after Stop', async () => {
    const stopped = new AbortController();
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const { response } = await fixtureResponse(init?.body as FormData);
      const payload = await response.json() as { data: unknown };
      stopped.abort();
      return Response.json({ data: payload.data });
    });
    await expect(setup(fetcher).imageEdit({ ...request, quality: 'low' }, stopped.signal)).rejects.toMatchObject({
      dispatch: 'sent', receipt: { chargedMicros: hold, costStatus: 'upper-bound' },
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('rejects undisclosed references and mismatched digests before any send', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const service = setup(fetcher);
    await expect(service.imageEdit({ ...request, approvedReferences: [{ ...references[0]!, disclosed: false }] } as unknown as GeneralImageServiceRequest, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    await expect(service.imageEdit({ ...request, approvedReference: references[0], approvedReferenceDigests: ['0'.repeat(64)] }, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses reported usage and published rates to settle the shared reservation', async () => {
    const ledger = createInMemoryImageReservationLedger();
    const assignmentId = 'settlement';
    await ledger.checkOrCreateAssignment(assignmentId, hold);
    const runner = createPaidImageCallRunner(() => ledger);
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      expect(ledger.assignmentSnapshot(assignmentId).heldMicros).toBe(hold);
      return (await fixtureResponse(init?.body as FormData)).response;
    });
    const reservationId = await runner.reserveSingle({ assignmentId, taskId: request.taskId, reservedMicros: hold });
    const outcome = await runner.dispatchReserved({
      reservationId: reservationId!,
      assignmentId,
      reservedMicros: hold,
      signal,
      dispatch: adapterSignal => setup(fetcher).imageEdit(request, adapterSignal),
    });
    expect(outcome).toMatchObject({
      kind: 'ok',
      receipt: { chargedMicros: 100 * 5 + 1600 * 8 + 2500 * 30, costStatus: 'actual', reservedMicros: hold, pricingBasis,
        usage: { textInputTokens: 100, imageInputTokens: 1600, imageOutputTokens: 2500 } },
    });
    expect(ledger.assignmentSnapshot(assignmentId)).toMatchObject({ settledMicros: 88_300, heldMicros: 0 });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('cannot invoke the transport without a live spending reservation', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('limited', hold - 1);
    const runner = createPaidImageCallRunner(() => ledger);
    expect(await runner.reserveSingle({ assignmentId: 'limited', taskId: request.taskId, reservedMicros: hold })).toBeNull();
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({}, { status: 503 }));
    const outcome = await runner.dispatchReserved({
      reservationId: 'never-admitted',
      assignmentId: 'limited',
      reservedMicros: hold,
      signal,
      dispatch: adapterSignal => setup(fetcher).imageEdit(request, adapterSignal),
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ kind: 'notSent', failure: { reason: 'allowance-insufficient' } });
  });

  it.each(recorded.failures)('makes one request and classifies $status as $kind', async ({ status, body, kind, reason }) => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(body, { status }));
    await expect(setup(fetcher).imageEdit(request, signal)).rejects.toMatchObject({
      kind, reason, dispatch: 'sent', receipt: { chargedMicros: 0, costStatus: 'reported', usageStatus: 'no-charge-reported' },
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

describe('openAIImageService.paidReturn', () => {
  const side = 128;
  const padding = (1024 - side) / 2;
  const source = new Uint8Array(side * side * 4);
  const clean = new Uint8Array(source.length);
  const mask = new Uint8Array(source.length);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const at = (y * side + x) * 4;
    const tone = Math.round(115 + 31 * Math.sin(x * 0.59 + y * 0.44) + 23 * Math.cos(x * 0.26 - y * 0.8));
    clean.set([tone, tone - 10, tone - 18, 255], at);
    const marked = x >= 46 && x < 82 && y >= 46 && y < 82 && !(x === 46 && y === 59);
    if (marked) mask[at + 3] = 255;
    source.set(marked && x >= 49 && x < 79 && y >= 49 && y < 79 ? [210, 13, 40, 255] : clean.subarray(at, at + 4), at);
  }

  function asset(role: 'source' | 'mask', bytes: Uint8Array): GeneralImageAsset {
    return { id: role, name: role, role, ...encodeGeneralImagePixels(side, side, bytes)! };
  }

  function adapter(shift: number, toneOffset: number, rawNeighbour: boolean) {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const image = (init?.body as FormData).get('image[]') as File;
      const uploaded = await decodePngPixels(new Uint8Array(await image.arrayBuffer()));
      expect([uploaded.width, uploaded.height]).toEqual([1024, 1024]);
      for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
        const from = (y * side + Math.max(0, Math.min(side - 1, x - shift))) * 4;
        const at = ((y + padding) * 1024 + x + padding) * 4;
        for (let c = 0; c < 3; c++) uploaded.data[at + c] = clean[from + c]! + toneOffset;
        if (rawNeighbour && x === 45 && y === 59) uploaded.data.set([240, 40, 45, 255], at);
      }
      return Response.json({ data: [{ b64_json: Buffer.from(encodeRgba8Png(uploaded)).toString('base64') }] });
    });
    return {
      fetcher,
      run: () => createOpenAIImageService({ apiKey: 'fixture-key', fetcher, maxCostMicrosPerCall: 500_000 }).imageEdit({
        version: GENERAL_IMAGE_PROTOCOL, taskId: 'paid-return', intentEpoch: 0, prompt: 'Remove the printed mark. Continue the adjacent textured surface.',
        source: asset('source', source), mask: asset('mask', mask), maxCostMicros: 500_000,
      }, new AbortController().signal),
    };
  }

  it.each([
    { name: 'aligned truth', shift: 0, toneOffset: 0, rawNeighbour: false },
    { name: 'two-pixel carrier shift', shift: 2, toneOffset: 0, rawNeighbour: false },
    { name: 'mild exposure drift', shift: 0, toneOffset: 5, rawNeighbour: false },
    { name: 'tampered exterior neighbour', shift: 0, toneOffset: 0, rawNeighbour: true },
  ])('routes $name through registration, ring calibration, spill checking and pixel lock', async ({ shift, toneOffset, rawNeighbour }) => {
    const { fetcher, run } = adapter(shift, toneOffset, rawNeighbour);
    const result = await run();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(result.measurements).toMatchObject({ carrierRegistrationChecked: 1, boundarySpillChecked: 1, outsideFeatherMaxDelta: 0 });
    expect(result.measurements.driftCalibrationPixels).toBeGreaterThan(0);
    if (shift) expect(result.measurements.registrationShiftX).toBeCloseTo(shift, 1);
    if (toneOffset) expect(result.measurements.driftDeltaEOutsideAfter).toBeLessThan(result.measurements.driftDeltaEOutsideBefore!);
    const bytes = decodeGeneralImagePixels(result.pixels)!;
    let outsideChanges = 0;
    let insideError = 0;
    let insideSamples = 0;
    for (let at = 0; at < bytes.length; at += 4) {
      expect(bytes[at + 3]).toBe(source[at + 3]);
      if (!mask[at + 3]) {
        if (bytes[at] !== source[at] || bytes[at + 1] !== source[at + 1] || bytes[at + 2] !== source[at + 2]) outsideChanges++;
      } else {
        for (let channel = 0; channel < 3; channel++) insideError += Math.abs(bytes[at + channel]! - clean[at + channel]!);
        insideSamples += 3;
      }
    }
    expect(outsideChanges).toBe(0);
    expect(insideError / insideSamples).toBeLessThan(3);
  });

  it.each([false, true])('executes the crop-only removal check with invented detail=%s', async invented => {
    const width = 590, height = 590;
    const marked = new Uint8Array(width * height * 4);
    const edit = new Uint8Array(marked.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const ink = x >= 270 && x < 320 && y >= 274 && y < 306;
      marked.set(ink ? [207, 13, 23, 255] : [133, 133, 133, 255], at);
      if (x >= 248 && x < 342 && y >= 248 && y < 342) edit[at + 3] = 255;
    }
    const make = (role: 'source' | 'mask', data: Uint8Array): GeneralImageAsset =>
      ({ name: role, id: role, role, ...encodeGeneralImagePixels(width, height, data)! });
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const form = init?.body as FormData;
      const file = form.get('image[]') as File;
      const guideFile = form.get('mask') as File;
      const raw = await decodePngPixels(new Uint8Array(await file.arrayBuffer()));
      const guide = await decodePngPixels(new Uint8Array(await guideFile.arrayBuffer()));
      for (let y = 0; y < raw.height; y++) for (let x = 0; x < raw.width; x++) {
        const at = (y * raw.width + x) * 4;
        if (guide.data[at + 3] !== 0) continue;
        const tone = invented && x >= 470 && x < 555 && y >= 470 && y < 555 ? 20 : 133;
        raw.data.set([tone, tone, tone, 255], at);
      }
      return Response.json({ data: [{ b64_json: Buffer.from(encodeRgba8Png(raw)).toString('base64') }] });
    });
    const result = createOpenAIImageService({ apiKey: 'fixture-key', fetcher, maxCostMicrosPerCall: 500_000 }).imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'crop-only', intentEpoch: 0, source: make('source', marked), mask: make('mask', edit),
      prompt: 'Remove the printed mark and continue the adjacent surface.', cropOnly: true, quality: 'low', maxCostMicros: 500_000,
    }, new AbortController().signal);
    if (invented) {
      await expect(result).rejects.toMatchObject({ dispatch: 'sent', reason: 'protected-product-check-failed', receipt: { costStatus: 'upper-bound' } });
    } else {
      await expect(result).resolves.toMatchObject({ measurements: { hallucinationChecksRun: 1, isolatedEdgeComponents: 0, outsideFeatherMaxDelta: 0 } });
    }
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('sends carrier-sized clean-plate positive prompts on OpenAI cropOnly without double-wrapping and rejects invalid patchKind', async () => {
    const width = 590, height = 590;
    const marked = new Uint8Array(width * height * 4);
    const edit = new Uint8Array(marked.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const ink = x >= 270 && x < 320 && y >= 274 && y < 306;
      marked.set(ink ? [207, 13, 23, 255] : [133, 133, 133, 255], at);
      if (x >= 248 && x < 342 && y >= 248 && y < 342) edit[at + 3] = 255;
    }
    const make = (role: 'source' | 'mask', data: Uint8Array): GeneralImageAsset =>
      ({ name: role, id: role, role, ...encodeGeneralImagePixels(width, height, data)! });
    const prompts: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const form = init?.body as FormData;
      prompts.push(String(form.get('prompt')));
      const file = form.get('image[]') as File;
      const guideFile = form.get('mask') as File;
      const raw = await decodePngPixels(new Uint8Array(await file.arrayBuffer()));
      const guide = await decodePngPixels(new Uint8Array(await guideFile.arrayBuffer()));
      for (let y = 0; y < raw.height; y++) for (let x = 0; x < raw.width; x++) {
        const at = (y * raw.width + x) * 4;
        if (guide.data[at + 3] !== 0) continue;
        raw.data.set([133, 133, 133, 255], at);
      }
      return Response.json({ data: [{ b64_json: Buffer.from(encodeRgba8Png(raw)).toString('base64') }] });
    });
    const service = createOpenAIImageService({ apiKey: 'fixture-key', fetcher, maxCostMicrosPerCall: 500_000 });
    const { paidPatchPrompt } = await import('./paidPatchPrompt');
    const preformatted = paidPatchPrompt('Replace old badge with BrandY.', { kind: 'clean-plate', width: 256, height: 256 });
    const req = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'crop-clean-plate', intentEpoch: 0,
      source: make('source', marked), mask: make('mask', edit),
      prompt: preformatted, cropOnly: true as const, quality: 'low' as const, maxCostMicros: 500_000,
    };
    await expect(service.imageEdit({ ...req, patchKind: 'bad-kind' as unknown as 'clean-plate' }, new AbortController().signal)).rejects.toMatchObject({
      kind: 'input', dispatch: 'notSent', reason: 'invalid-input',
    });
    expect(prompts).toHaveLength(0);

    await expect(service.imageEdit({ ...req, patchKind: 'clean-plate' }, new AbortController().signal)).resolves.toMatchObject({
      measurements: { outsideFeatherMaxDelta: 0 },
    });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]!.length).toBeLessThanOrEqual(400);
    expect(prompts[0]).toContain('Edit this photograph in place to return the 1024x1024 px photograph.');
    expect(prompts[0]).toContain('leaving the reconstructed surface blank.');
    expect(prompts[0]).not.toContain('(256x256 px)');
    expect(prompts[0]).not.toContain('BrandY');
    expect((prompts[0]!.match(/Edit this photograph in place to return the/gu) ?? []).length).toBe(1);
  });
});

describe('openAIImageAlpha', () => {
const sourceBytes = Uint8Array.from([120, 140, 160, 127, 80, 100, 120, 255]);
const request: GeneralImageServiceRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'alpha', intentEpoch: 0,
  source: { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(2, 1, sourceBytes)! },
  mask: null, prompt: 'Change the lighting.', maxCostMicros: 500_000,
};

describe('OpenAI straight-alpha carrier decode', () => {
  it('flags an empty transparent addition using the existing measured critic check', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const form = init!.body as FormData;
      const uploaded = await decodePngPixels(new Uint8Array(await (form.get('image[]') as Blob).arrayBuffer()));
      const mask = await decodePngPixels(new Uint8Array(await (form.get('mask') as Blob).arrayBuffer()));
      for (let i = 0; i < uploaded.data.length; i += 4) {
        if (mask.data[i + 3] === 0) uploaded.data.set([255, 0, 255, 0], i);
        else uploaded.data[i + 3] = 255;
      }
      return Response.json({ data: [{ b64_json: Buffer.from(encodeRgba8Png(uploaded)).toString('base64') }] });
    });
    const service = createOpenAIImageService({ apiKey: 'fixture', maxCostMicrosPerCall: 500_000, fetcher });
    const result = await service.imageEdit({ ...request, prompt: 'Add a badge inside the selected area.',
      mask: { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(2, 1, Uint8Array.from([0, 0, 0, 255, 0, 0, 0, 0]))! },
    }, new AbortController().signal);
    const output = decodeGeneralImagePixels(result.pixels)!;
    expect(output).toEqual(sourceBytes);
    expect(result.measurements.providerAlphaPixels).toBe(1);
    let changedPixels = 0, absoluteDelta = 0;
    for (let i = 0; i < output.length; i += 4) {
      let delta = 0;
      for (let c = 0; c < 3; c++) delta += Math.abs(output[i + c]! - sourceBytes[i + c]!);
      absoluteDelta += delta;
      if (delta > 0) changedPixels++;
    }
    const review: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'empty-addition', intentEpoch: 0, role: 'critic',
      routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 0,
      planAllowed: false, goal: 'Add a badge inside the selected area.', assets: [], journal: [], previews: [],
      feedback: '', shareEvidence: true, remainingInspections: 0, observations: [], userDirections: [], previousProgram: null,
      remainingExperiments: 0, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [], step: 1,
      browserMeasurement: { totalPixels: 2, changedPixels, meanAbsoluteDelta: absoluteDelta / 6, maxOutsideMaskDelta: 0, opaquePixels: 1 },
    };
    expect(evaluateGeneralImageMinimumVisibleChange(review)).toMatchObject({ belowMinimum: true, reason: 'zero changed pixels' });
    console.info('empty addition: 1 adapter normalization, 1 existing critic flag; no new refusal guard');
  });
  it.each([false, true])('flattens invisible RGB before composition, streaming=%s', async streaming => {
    const outputs: Uint8Array[] = [];
    const results = [];
    for (const transparent of [true, false]) {
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
        const form = init!.body as FormData;
        const uploaded = await decodePngPixels(new Uint8Array(await (form.get('image[]') as Blob).arrayBuffer()));
        for (let i = 0; i < uploaded.data.length; i += 4) {
          if (transparent) uploaded.data.set([255, 0, 255, 0], i);
          else uploaded.data[i + 3] = 255;
        }
        const b64_json = Buffer.from(encodeRgba8Png(uploaded)).toString('base64');
        return streaming ? new Response([
          { type: 'image_edit.partial_image', partial_image_index: 0, b64_json },
          { type: 'image_edit.completed', b64_json },
        ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
          : Response.json({ data: [{ b64_json }] });
      });
      const service = createOpenAIImageService({ apiKey: 'fixture', maxCostMicrosPerCall: 500_000, fetcher });
      const partial = vi.fn((frame: { pixels: Parameters<typeof decodeGeneralImagePixels>[0] }) => outputs.push(decodeGeneralImagePixels(frame.pixels)!));
      const result = await service.imageEdit(request, new AbortController().signal, streaming ? partial : undefined);
      expect(fetcher).toHaveBeenCalledOnce();
      if (streaming) expect(partial).toHaveBeenCalledOnce();
      expect(result.measurements.providerAlphaPixels).toBe(transparent ? 1024 * 1024 : 0);
      expect(decodeGeneralImagePixels(result.pixels)).toEqual(sourceBytes);
      results.push(result);
    }
    const withoutCount = (measurements: Readonly<Record<string, number>>) => {
      const { providerAlphaPixels: _count, ...rest } = measurements;
      return rest;
    };
    expect(results[0]!.pixels).toEqual(results[1]!.pixels);
    expect(withoutCount(results[0]!.measurements)).toEqual(withoutCount(results[1]!.measurements));
    if (streaming) expect(outputs).toEqual([sourceBytes, sourceBytes]);
    console.info(`alpha adapter path: ${streaming ? 4 : 2} decoded frames`);
  });
});
});
