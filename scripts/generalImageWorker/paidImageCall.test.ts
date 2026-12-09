import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { MAX_SANE_IMAGE_CHARGE_MICROS } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageImageReceipt, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { ImageServiceFailure } from './imageServiceFailure';
import { attachAdapterSettlementEvidence, createPaidImageCallRunner, resolvePaidImageSettlement, splitQuoteMicros } from './paidImageCall';
import { createGeneralImageProviderBackend } from './provider';
import { createGeminiImageService } from './geminiImageService';
import * as imagePrices from './imagePrices';

const VALID_RESULT: GeneralImageServiceResult = {
  pixels: { width: 1, height: 1, rgbaBase64: 'AQID/w==' },
  summary: 'ok',
  measurements: {},
  chargedMicros: 47_000,
  reservedMicros: 1_500_000,
  costStatus: 'actual',
  usage: {
    textInputTokens: 100,
    imageInputTokens: 200,
    cachedTextInputTokens: 0,
    cachedImageInputTokens: 0,
    imageOutputTokens: 1_120,
  },
};

describe('PaidImageCallRunner (Rulings 3, 6, 7)', () => {
  it('Ruling 3: refuses dispatch and releases a queued hold as notSent when a prior overage put the assignment over budget', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.setSpendCaps({ sessionMicros: 7_000_000, dailyMicros: 7_000_000 });
    await ledger.checkOrCreateAssignment('asg-1', 6_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);

    const runId = await runner.reserveSingle({ assignmentId: 'asg-1', taskId: 't-1', reservedMicros: 1_500_000 });
    const opts = await runner.reserveMany({ assignmentId: 'asg-1', taskId: 't-2', count: 3, reservedMicrosPerCall: 1_500_000 });
    expect(runId).toBeTruthy();
    expect(opts).toHaveLength(3);

    // Running call settles at $2.100001 (overage!).
    const runOutcome = await runner.dispatchReserved({
      reservationId: runId!,
      reservedMicros: 1_500_000,
      signal: new AbortController().signal,
      dispatch: async () => ({ ...VALID_RESULT, chargedMicros: 2_100_001 }),
    });
    expect(runOutcome.kind).toBe('ok');

    // Option 1 must NOT invoke dispatch because $2.100001 + $4.50 > $6.00.
    const spyOpt1 = vi.fn(async () => VALID_RESULT);
    const opt1Outcome = await runner.dispatchReserved({
      reservationId: opts![0]!,
      reservedMicros: 1_500_000,
      signal: new AbortController().signal,
      dispatch: spyOpt1,
    });
    expect(spyOpt1).not.toHaveBeenCalled();
    expect(opt1Outcome.kind).toBe('notSent');
    expect(ledger.get(opts![0]!)?.status).toBe('released');

    // Options 2 and 3 now fit ($2.100001 + $3.00 <= $6.00).
    const opt2Outcome = await runner.dispatchReserved({
      reservationId: opts![1]!,
      reservedMicros: 1_500_000,
      signal: new AbortController().signal,
      dispatch: async () => VALID_RESULT,
    });
    expect(opt2Outcome.kind).toBe('ok');
  });

  it.each([
    ['negative', -1_000_000],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['non-integer', 47_000.5],
    ['over-sane-cap', MAX_SANE_IMAGE_CHARGE_MICROS + 1],
  ])('Ruling 6: treats malformed failure receipt (%s) as no usable usage, settles at pricing figure estimated, and flags invalidUsageFlag', async (_label, badMicros) => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-bad', 2_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);

    const resId = await runner.reserveSingle({ assignmentId: 'asg-bad', taskId: 't-1', reservedMicros: 1_500_000 });
    expect(resId).toBeTruthy();

    const badReceipt = {
      chargedMicros: badMicros,
      costStatus: 'actual' as const,
      reservedMicros: 1_500_000,
      usage: VALID_RESULT.usage,
    } as GeneralImageImageReceipt;

    const outcome = await runner.dispatchReserved({
      reservationId: resId!,
      reservedMicros: 1_500_000,
      pricingMicros: 795_456,
      signal: new AbortController().signal,
      dispatch: async () => {
        throw new ImageServiceFailure('unknown', 'sent', 'Upstream error with corrupt usage', undefined, undefined, badReceipt);
      },
    });

    expect(outcome.kind).toBe('failed-settled');
    if (outcome.kind === 'failed-settled') {
      expect(outcome.estimated).toBe(true);
      expect(outcome.receipt.chargedMicros).toBe(795_456);
      expect(outcome.receipt.costStatus).toBe('upper-bound');
      expect(outcome.record?.invalidUsageFlag).toBe(true);
    }
    const snap = ledger.assignmentSnapshot('asg-bad');
    expect(Number.isFinite(snap.remainingMicros)).toBe(true);
    expect(snap.settledMicros).toBe(795_456);
    expect(snap.remainingMicros).toBe(2_000_000 - 795_456);
    // Balance cannot rise or admit another $1.50 hold under $2.00!
    expect(await runner.reserveSingle({ assignmentId: 'asg-bad', taskId: 't-2', reservedMicros: 1_500_000 })).toBeNull();
  });

  it('Ruling 7: settles sent failures without usage at the request pricing figure (not the hold), labelled estimated', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-pricing', 2_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);

    const resId = await runner.reserveSingle({ assignmentId: 'asg-pricing', taskId: 't-1', reservedMicros: 1_500_000 });
    const outcome = await runner.dispatchReserved({
      reservationId: resId!,
      reservedMicros: 1_500_000,
      pricingMicros: 795_456,
      signal: new AbortController().signal,
      dispatch: async () => {
        throw new ImageServiceFailure('unknown', 'sent', 'HTTP 500 without usage');
      },
    });
    expect(outcome.kind).toBe('failed-settled');
    if (outcome.kind === 'failed-settled') {
      expect(outcome.estimated).toBe(true);
      expect(outcome.receipt.chargedMicros).toBe(795_456);
      expect(outcome.receipt.costStatus).toBe('upper-bound');
    }
    expect(ledger.assignmentSnapshot('asg-pricing').settledMicros).toBe(795_456);
  });

  it('OpenAI settles only a delivered image when failed or invalid replies lack valid usage', async () => {
    const inputSpy = vi.spyOn(imagePrices, 'openAIImageInputTokenBound').mockReturnValue(1000);
    try {
    expect(splitQuoteMicros(100, 3)).toEqual([34, 33, 33]);
    expect(splitQuoteMicros(664_305, 3)).toEqual([221_435, 221_435, 221_435]);

    const src = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 255]))!, id: 'source', name: 'Photo', role: 'source' as const };
    const req: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-oai', intentEpoch: 0, prompt: 'Warm the photo', source: src, mask: null, maxCostMicros: 250_000 };
    const makePngB64 = () => {
      const data = new Uint8Array(1024 * 1024 * 4);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      return Buffer.from(encodeRgba8Png({ width: 1024, height: 1024, data })).toString('base64');
    };
    const badUsage = { input_tokens: 1500, output_tokens: -1, total_tokens: 1499, input_tokens_details: { text_tokens: 500, image_tokens: 1000 } };

    // A provider error with no image or usage supplies no charge evidence.
    {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment('asg-oai-500', 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);
      const backend = createGeneralImageProviderBackend({
        workerId: 'w',
        environment: { OPENAI_API_KEY: 'fixture' },
        fetcher: vi.fn<typeof fetch>(async () => new Response('server error', { status: 500 })),
        imageService: { maxCostMicrosPerCall: 250_000 },
      });
      const resId = (await runner.reserveSingle({ assignmentId: 'asg-oai-500', taskId: 't-1', reservedMicros: 250_000 }))!;
      const outcome = await runner.dispatchReserved({
        reservationId: resId,
        assignmentId: 'asg-oai-500',
        reservedMicros: 250_000,
        signal: new AbortController().signal,
        dispatch: sig => backend.imageEdit(req, sig),
      });
      expect(outcome.kind).toBe('failed-settled');
      expect(ledger.assignmentSnapshot('asg-oai-500')).toMatchObject({ settledMicros: 0, heldMicros: 0 });
      expect(ledger.get(resId)).toMatchObject({ estimated: false, usageStatus: 'no-charge-reported' });
    }

    // Invalid usage remains visible even when the malformed reply produces no charge.
    {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment('asg-oai-neg', 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);
      const backend = createGeneralImageProviderBackend({
        workerId: 'w',
        environment: { OPENAI_API_KEY: 'fixture' },
        fetcher: vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: 'not-a-png' }], usage: badUsage }), { status: 200 })),
        imageService: { maxCostMicrosPerCall: 250_000 },
      });
      const resId = (await runner.reserveSingle({ assignmentId: 'asg-oai-neg', taskId: 't-1', reservedMicros: 250_000 }))!;
      const outcome = await runner.dispatchReserved({
        reservationId: resId,
        assignmentId: 'asg-oai-neg',
        reservedMicros: 250_000,
        signal: new AbortController().signal,
        dispatch: sig => backend.imageEdit(req, sig),
      });
      expect(outcome.kind).toBe('failed-settled');
      expect(ledger.assignmentSnapshot('asg-oai-neg')).toMatchObject({ settledMicros: 0, heldMicros: 0 });
      expect(ledger.get(resId)).toMatchObject({ invalidUsageFlag: true, estimated: false, usageStatus: 'no-charge-reported' });
    }

    // 3. OpenAI native 3-image HTTP 200 with negative usage -> settles at total quote ($0.664305) across 3 calls AND flags invalidUsageFlag.
    {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment('asg-oai-3', 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);
      const pngB64 = makePngB64();
      const backend = createGeneralImageProviderBackend({
        workerId: 'w',
        environment: { OPENAI_API_KEY: 'fixture' },
        fetcher: vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
          data: [{ b64_json: pngB64 }, { b64_json: pngB64 }, { b64_json: pngB64 }],
          usage: badUsage,
        }), { status: 200 })),
        imageService: { maxCostMicrosPerCall: 250_000 },
      });
      const resIds = (await runner.reserveMany({ assignmentId: 'asg-oai-3', taskId: 't-1', count: 3, reservedMicrosPerCall: 250_000 }))!;
      const outcomes = await runner.dispatchReservedBatch({
        reservationIds: resIds,
        assignmentId: 'asg-oai-3',
        reservedMicrosPerCall: 250_000,
        signal: new AbortController().signal,
        dispatch: sig => backend.imageEditMany!(req, 3, sig),
      });
      expect(outcomes.every(o => o.kind === 'ok')).toBe(true);
      expect(ledger.assignmentSnapshot('asg-oai-3').settledMicros).toBe(664_305);
      expect(resIds.every(id => ledger.get(id)?.invalidUsageFlag === true && ledger.get(id)?.estimated === true)).toBe(true);
    }

    // A failed native batch with no usage or image settles each reservation at zero.
    {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment('asg-oai-3-500', 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);
      const backend = createGeneralImageProviderBackend({
        workerId: 'w',
        environment: { OPENAI_API_KEY: 'fixture' },
        fetcher: vi.fn<typeof fetch>(async () => new Response('boom', { status: 500 })),
        imageService: { maxCostMicrosPerCall: 250_000 },
      });
      const resIds = (await runner.reserveMany({ assignmentId: 'asg-oai-3-500', taskId: 't-1', count: 3, reservedMicrosPerCall: 250_000 }))!;
      const outcomes = await runner.dispatchReservedBatch({
        reservationIds: resIds,
        assignmentId: 'asg-oai-3-500',
        reservedMicrosPerCall: 250_000,
        signal: new AbortController().signal,
        dispatch: sig => backend.imageEditMany!(req, 3, sig),
      });
      expect(outcomes.every(o => o.kind === 'failed-settled')).toBe(true);
      expect(ledger.assignmentSnapshot('asg-oai-3-500')).toMatchObject({ settledMicros: 0, heldMicros: 0 });
      expect(resIds.every(id => ledger.get(id)?.usageStatus === 'no-charge-reported')).toBe(true);
    }

    // 5. Gemini HTTP 500 with negative usage -> settles at Gemini quote ($0.598848) and flags invalidUsageFlag.
    {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment('asg-gem-neg', 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);
      const gemini = createGeminiImageService({
        model: 'gemini-nano-banana-2.1',
        apiKey: 'fixture-key',
        maxCostMicrosPerCall: 1_500_000,
        fetcher: vi.fn<typeof fetch>(async url => {
          if (String(url).includes('/v1/models')) {
            return new Response(JSON.stringify({ models: [{ name: 'models/gemini-nano-banana-2.1' }] }), { status: 200 });
          }
          return new Response(JSON.stringify({
            model: 'gemini-nano-banana-2.1',
            usage: { total_input_tokens: -5, total_output_tokens: 100 },
          }), { status: 500 });
        }),
      });
      const resId = (await runner.reserveSingle({ assignmentId: 'asg-gem-neg', taskId: 't-1', reservedMicros: 1_500_000 }))!;
      const outcome = await runner.dispatchReserved({
        reservationId: resId,
        assignmentId: 'asg-gem-neg',
        reservedMicros: 1_500_000,
        signal: new AbortController().signal,
        dispatch: sig => gemini.imageEdit({ ...req, maxCostMicros: 1_500_000 }, sig),
      });
      expect(outcome.kind).toBe('failed-settled');
      expect(ledger.assignmentSnapshot('asg-gem-neg').settledMicros).toBe(598_848);
      expect(ledger.get(resId)?.invalidUsageFlag).toBe(true);
      expect(ledger.get(resId)?.estimated).toBe(true);
    }
    } finally {
      inputSpy.mockRestore();
    }
  });

  it('releases a timed-out hold when the adapter later proves it never dispatched', async () => {
    const ledger = createInMemoryImageReservationLedger();
    const assignmentId = 'asg-late-unsent';
    await ledger.checkOrCreateAssignment(assignmentId, 1_500_000, { modelMicros: 0, totalMicros: 1_500_000 });
    const runner = createPaidImageCallRunner(() => ledger, 30);
    const reservationId = (await runner.reserveSingle({ assignmentId, taskId: 't-1', reservedMicros: 1_500_000 }))!;
    let finishPreparation!: () => void;
    const preparation = new Promise<void>(resolve => { finishPreparation = resolve; });
    const outcome = await runner.dispatchReserved({
      assignmentId, reservationId, reservedMicros: 1_500_000, signal: new AbortController().signal,
      dispatch: async signal => {
        await preparation;
        expect(signal.aborted).toBe(true);
        throw new ImageServiceFailure('unknown', 'notSent');
      },
    });
    expect(outcome.kind).toBe('unconfirmed');
    expect(ledger.get(reservationId)?.status).toBe('unconfirmed');
    expect(ledger.assignmentSnapshot(assignmentId).blocked).toBe(true);
    await expect(ledger.release(reservationId)).resolves.toBe(false);

    finishPreparation();
    await vi.waitFor(() => expect(ledger.get(reservationId)?.status).toBe('released'));
    const settled = ledger.assignmentSnapshot(assignmentId);
    expect(settled.blocked).not.toBe(true);
    expect(settled).toMatchObject({ unconfirmedMicros: 0, settledMicros: 0 });
    await expect(runner.reserveSingle({ assignmentId, taskId: 't-2', reservedMicros: 1_500_000 })).resolves.toEqual(expect.any(String));
  });

  it('settles a late definite sent failure without a receipt that arrives after provider timeout (never left unconfirmed)', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-late-fail', 2_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 30);

    const resId = (await runner.reserveSingle({ assignmentId: 'asg-late-fail', taskId: 't-1', reservedMicros: 1_500_000 }))!;
    let rejectLate!: (err: unknown) => void;
    const outcome = await runner.dispatchReserved({
      reservationId: resId,
      assignmentId: 'asg-late-fail',
      reservedMicros: 1_500_000,
      pricingMicros: 795_456,
      signal: new AbortController().signal,
      dispatch: () => new Promise((_resolve, reject) => { rejectLate = reject; }),
    });
    expect(outcome.kind).toBe('unconfirmed');
    expect(ledger.assignmentSnapshot('asg-late-fail').unconfirmedMicros).toBe(1_500_000);

    // Late definite sent failure WITHOUT an attached receipt arrives after timeout -> settles at the quote ($0.795456)!
    rejectLate(new ImageServiceFailure('unknown', 'sent', 'Late HTTP 500 without receipt'));
    await vi.waitFor(() => {
      const snap = ledger.assignmentSnapshot('asg-late-fail');
      expect(snap.unconfirmedMicros).toBe(0);
      expect(snap.settledMicros).toBe(795_456);
    });
    expect(ledger.get(resId)?.status).toBe('settled');
    expect(ledger.get(resId)?.estimated).toBe(true);
  });

  it('settles failed no-image calls honestly ($0 when documented unbilled, published single-image price otherwise) and never under-counts calls that returned an image', async () => {
    // 1. Documented unbilled provider error (no image, no usage) -> $0, not billed (provider documentation).
    const unbilled = resolvePaidImageSettlement({
      reported: { kind: 'none', failedWithoutImage: true, failedNoImageEstimateMicros: 33_600, notBilledPerProviderDocs: true },
      quoteMicros: 795_456,
      reservedMicros: 1_500_000,
    });
    expect(unbilled).toEqual({
      chargedMicros: 0,
      costStatus: 'reported',
      estimated: false,
      invalidUsageFlag: false,
      usageStatus: 'not-billed-provider-docs',
    });

    // 2. Failed call without image and without documented non-billing -> published single-image price, estimated.
    const estimated1K = resolvePaidImageSettlement({
      reported: { kind: 'none', failedWithoutImage: true, failedNoImageEstimateMicros: 33_600 },
      quoteMicros: 795_456,
      reservedMicros: 1_500_000,
    });
    expect(estimated1K).toEqual({
      chargedMicros: 33_600,
      costStatus: 'upper-bound',
      estimated: true,
      invalidUsageFlag: false,
      usageStatus: 'estimated-failed-no-image',
    });

    // 3. Call that returned an image with NO usage keeps the full upper-bound quote even if evidence tries to pass failedWithoutImage on a success path.
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-image-no-usage', 2_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);
    const resId = (await runner.reserveSingle({ assignmentId: 'asg-image-no-usage', taskId: 't-img', reservedMicros: 1_500_000 }))!;
    const imageWithoutUsage: GeneralImageServiceResult = attachAdapterSettlementEvidence(
      { pixels: VALID_RESULT.pixels, summary: 'ok', measurements: {}, chargedMicros: 795_456, reservedMicros: 1_500_000, costStatus: 'upper-bound' },
      { quoteMicros: 795_456, failedWithoutImage: true, failedNoImageEstimateMicros: 33_600, notBilledPerProviderDocs: true },
    );
    const imgOutcome = await runner.dispatchReserved({
      reservationId: resId,
      assignmentId: 'asg-image-no-usage',
      reservedMicros: 1_500_000,
      signal: new AbortController().signal,
      dispatch: async () => imageWithoutUsage,
    });
    expect(imgOutcome.kind).toBe('ok');
    if (imgOutcome.kind === 'ok') {
      expect(imgOutcome.receipt.chargedMicros).toBe(795_456);
      expect(imgOutcome.receipt.costStatus).toBe('upper-bound');
      expect(imgOutcome.estimated).toBe(true);
    }
    expect(ledger.assignmentSnapshot('asg-image-no-usage').settledMicros).toBe(795_456);

    // 4. Corrupt/invalid usage on a failed no-image call still fails closed at the full upper-bound quote with invalidUsageFlag.
    const invalidUsageFailure = resolvePaidImageSettlement({
      reported: { kind: 'none', failedWithoutImage: true, failedNoImageEstimateMicros: 33_600, notBilledPerProviderDocs: true, invalidUsageFlag: true },
      quoteMicros: 795_456,
      reservedMicros: 1_500_000,
    });
    expect(invalidUsageFailure).toMatchObject({
      chargedMicros: 795_456,
      costStatus: 'upper-bound',
      estimated: true,
      invalidUsageFlag: true,
    });
  });
});

it.each([false, true])('retains adapter disclosure after worker settlement (failure=%s)', async failure => {
  const ledger = createInMemoryImageReservationLedger();
  const runner = createPaidImageCallRunner(() => ledger);
  const reservedMicros = 250_000;
  const assignmentId = 'disclosure';
  await ledger.checkOrCreateAssignment(assignmentId, reservedMicros);
  const reservationId = await runner.reserveSingle({ assignmentId, taskId: 'disclosure', reservedMicros });
  const disclosure = { scope: 'crop' as const, cropRect: { x: 5, y: 7, width: 50, height: 60 }, referenceCount: 0, outboundBytes: 12_345 };
  const result = await runner.dispatchReserved({
    assignmentId, reservationId: reservationId!, reservedMicros, signal: new AbortController().signal,
    dispatch: async () => {
      const sent = { ...VALID_RESULT, reservedMicros, disclosure };
      if (failure) throw new ImageServiceFailure('invalid', 'sent', undefined, undefined, undefined, sent);
      return sent;
    },
  });
  expect(result).toMatchObject({ kind: failure ? 'failed-settled' : 'ok', receipt: { disclosure } });
  expect(ledger.assignmentSnapshot(assignmentId).calls).toMatchObject([{ status: 'settled', disclosure }]);
});
