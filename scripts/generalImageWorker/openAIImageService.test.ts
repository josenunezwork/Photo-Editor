import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { planGeneralImageExpansion } from '@/lib/automation/generalImage/framing';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { imageServiceSupportsApprovedReferences } from '@/lib/automation/generalImage/approvedReferences';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import * as computePool from './computePool';
import { createOpenAIImageService } from './openAIImageService';
import { ImageServiceFailure, isImageQuotaRefusal } from './imageServiceFailure';
import { createPaidImageCallRunner } from './paidImageCall';
import recorded from './__fixtures__/openai-images/edits.json';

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
