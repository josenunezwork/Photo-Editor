import * as jpeg from 'jpeg-js';
import { describe, expect, it, vi } from 'vitest';
import type { Raster, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  createGeminiFullFrameImageService,
  GEMINI_IMAGE_MIN_RESERVATION_MICROS,
  selectGeminiFullFramePlan,
} from '../generalImageWorker/geminiImageService';
import { cropGeminiFocusWindow, prepareGeminiFullFrame } from '../generalImageWorker/geminiFrameMapping';
import {
  createLiveSpendLedger,
  DEFAULT_LIVE_SPEND_CAP_MICROS,
  diagnoseSurgicalRejection,
  dispatchLiveGeminiSurgicalCrop,
  LIVE_SINGLE_CALL_ABORT_MICROS,
  runDamageRepairRehearsal,
} from './rehearseDamageRepair';

const MODEL = 'gemini-nano-banana-2.1';
const SECRET_KEY = 'AIzaSyFakeTestSecretNeverLogged999';

function makeRailCase() {
  const width = 256;
  const height = 256;
  const pixels = width * height;
  const source = new Uint8Array(pixels * 4);
  const truth = new Uint8Array(pixels * 4);
  const draft = new Uint8Array(pixels * 4);
  const overlay = new Uint8Array(pixels);
  const authorized = new Uint8Array(pixels);
  const protectedMask = new Uint8Array(pixels);
  const defect = new Uint8Array(pixels);
  const collar = new Uint8Array(pixels);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const o = p * 4;
      const baseR = 165 + ((x * 7 + y * 13) % 9) - 4;
      const baseG = 168 + ((x * 5 + y * 11) % 9) - 4;
      const baseB = 172 + ((x * 3 + y * 17) % 9) - 4;
      const inRail = Math.abs(y - 128) <= 3;
      const rgb: [number, number, number] = inRail ? [28, 30, 34] : [baseR, baseG, baseB];
      truth.set([rgb[0], rgb[1], rgb[2], 255], o);
      source.set([rgb[0], rgb[1], rgb[2], 255], o);
      draft.set([rgb[0], rgb[1], rgb[2], 255], o);

      const inAuth = x >= 60 && x < 197 && y >= 66 && y < 190;
      if (inAuth) authorized[p] = 255;
      if (x >= 185 && x < 200 && y >= 142 && y < 150) {
        protectedMask[p] = 255;
        authorized[p] = 0;
      }
      const inOverlay = inAuth && x >= 112 && x < 144 && y >= 112 && y < 144;
      if (inOverlay) {
        overlay[p] = 255;
        source.set([
          Math.round(rgb[0] * 0.4 + 220 * 0.6),
          Math.round(rgb[1] * 0.4 + 36 * 0.6),
          Math.round(rgb[2] * 0.4 + 24 * 0.6),
          255,
        ], o);
      }
      if (inAuth && inRail && x >= 85 && x < 165) {
        draft.set([baseR, baseG, baseB, 255], o);
        defect[p] = 255;
        collar[p] = 255;
      }
    }
  }

  return {
    row: {
      id: 'test-vendor-01-broken-rail-and-junction',
      family: 'broken-rail-and-junction' as const,
      scene: { split: 'test' as const, scale: 'vendor' as const },
      sha256: '0'.repeat(64),
      components: ['railBreak'],
      insideRgbMae: 100,
      defectPixels: 350,
    },
    source: { width, height, data: source } as Raster,
    truth: { width, height, data: truth } as Raster,
    draft: { width, height, data: draft } as Raster,
    overlay,
    authorized,
    protected: protectedMask,
    defect,
    repairCollar: collar,
  };
}

function makeGenerativeRequest(item: ReturnType<typeof makeRailCase>) {
  const roi = { x: 88, y: 112, width: 74, height: 32 };
  const cropData = new Uint8Array(roi.width * roi.height * 4);
  const alpha = new Uint8Array(roi.width * roi.height);
  for (let ry = 0; ry < roi.height; ry++) {
    for (let rx = 0; rx < roi.width; rx++) {
      const sx = roi.x + rx;
      const sy = roi.y + ry;
      const srcOffset = (sy * 256 + sx) * 4;
      cropData.set(item.source.data.subarray(srcOffset, srcOffset + 4), (ry * roi.width + rx) * 4);
      if (Math.abs(sy - 128) <= 5 && sx >= 98 && sx < 152) {
        alpha[ry * roi.width + rx] = 255;
      }
    }
  }
  const rgbCrop: RgbCrop = { width: roi.width, height: roi.height, roi, data: cropData };
  return {
    cropOnly: true as const,
    patchKind: 'surgical-repair' as const,
    prompt: 'Magnified crop (74x32 px) of a photograph; keep exact framing, scale, and every pixel outside the white mask unchanged. Inside the small white repair mask, reconstruct the damaged broken-rail-or-silhouette so crossing rails, panel edges, tone, and fine grain align continuously with the intact surround. Duplicate no adjacent numbers or stamps.',
    refs: [] as readonly string[],
    rgbCrop,
    alpha,
    ring: new Uint8Array(alpha.length),
  };
}

function makeCarrierReply(
  item: ReturnType<typeof makeRailCase>,
  request: ReturnType<typeof makeGenerativeRequest>,
  targetPixels: Uint8Array,
  usage: Record<string, unknown>,
) {
  const maskRgba = new Uint8Array(256 * 256 * 4);
  for (let ry = 0; ry < request.rgbCrop.height; ry++) {
    for (let rx = 0; rx < request.rgbCrop.width; rx++) {
      const a = request.alpha[ry * request.rgbCrop.width + rx]!;
      const p = (request.rgbCrop.roi.y + ry) * 256 + (request.rgbCrop.roi.x + rx);
      maskRgba.fill(a, p * 4, p * 4 + 4);
    }
  }
  const plan = selectGeminiFullFramePlan(256, 256, maskRgba, request.prompt, 'auto', 'auto', false, item.source.data, false)!;
  expect(plan.focus).not.toBeNull();
  const carrierRgba = prepareGeminiFullFrame(cropGeminiFocusWindow(targetPixels, plan.focus!), plan.mapping);
  const jpegData = jpeg.encode({ width: plan.canvas.width, height: plan.canvas.height, data: carrierRgba }, 100).data;
  return {
    plan,
    response: () => new Response(JSON.stringify({
      status: 'completed',
      model: MODEL,
      usage,
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: Buffer.from(jpegData).toString('base64') }] }],
    }), { status: 200 }),
  };
}

describe('rehearseDamageRepair live Gemini adapter mode', () => {
  it('routes surgical dispatch through createGeminiFullFrameImageService and records actual ledger spend', async () => {
    const item = makeRailCase();
    const request = makeGenerativeRequest(item);
    // Construct a candidate frame that keeps exterior identical to source and fills the masked rail with truth.
    const edited = item.source.data.slice();
    for (let y = 123; y <= 133; y++) {
      for (let x = 98; x < 152; x++) {
        const o = (y * 256 + x) * 4;
        edited.set(item.truth.data.subarray(o, o + 4), o);
      }
    }
    const usage = {
      total_input_tokens: 2200,
      total_output_tokens: 1120,
      total_thought_tokens: 200,
      total_tokens: 3520,
      input_tokens_by_modality: [{ modality: 'image', tokens: 2000 }, { modality: 'text', tokens: 200 }],
      output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }],
    };
    const { response } = makeCarrierReply(item, request, edited, usage);
    let postCount = 0;
    const sentBodies: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') {
        return new Response(JSON.stringify({ models: [{ name: `models/${MODEL}` }] }), { status: 200 });
      }
      postCount++;
      sentBodies.push(String(init.body));
      return response();
    });

    const service = createGeminiFullFrameImageService({
      apiKey: SECRET_KEY,
      maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
      fetcher,
    });
    const signal = new AbortController().signal;
    const serviceStatus = await service.status(signal);
    const ledger = createLiveSpendLedger(DEFAULT_LIVE_SPEND_CAP_MICROS);

    const dispatched = await dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal);
    expect(postCount).toBe(1);
    expect(sentBodies[0]).toContain('Inside the small white repair mask, reconstruct the damaged broken-rail-or-silhouette');
    expect(dispatched.crop.width).toBe(request.rgbCrop.width);
    expect(dispatched.crop.height).toBe(request.rgbCrop.height);
    // 2200 * 1.5 + 1120 * 30 + 200 * 7.5 = 3300 + 33600 + 1500 = 38,400 micros ($0.0384)
    expect(dispatched.entry.status).toBe('ok');
    expect(dispatched.entry.costStatus).toBe('actual');
    expect(dispatched.entry.chargedMicros).toBe(38_400);
    expect(ledger.settledMicros).toBe(38_400);
    expect(ledger.aborted).toBe(false);
    expect(JSON.stringify(ledger)).not.toContain(SECRET_KEY);
  });

  it('enforces the hard spending cap before dispatch and blocks further provider calls', async () => {
    const item = makeRailCase();
    const request = makeGenerativeRequest(item);
    const usage = {
      total_input_tokens: 2200,
      total_output_tokens: 1120,
      total_thought_tokens: 200,
      total_tokens: 3520,
      input_tokens_by_modality: [{ modality: 'image', tokens: 2000 }, { modality: 'text', tokens: 200 }],
      output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }],
    };
    const { response } = makeCarrierReply(item, request, item.source.data, usage);
    let postCount = 0;
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') {
        return new Response(JSON.stringify({ models: [{ name: `models/${MODEL}` }] }), { status: 200 });
      }
      postCount++;
      return response();
    });

    const service = createGeminiFullFrameImageService({
      apiKey: SECRET_KEY,
      maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
      fetcher,
    });
    const signal = new AbortController().signal;
    const serviceStatus = await service.status(signal);
    // Cap = 150,000 micros ($0.15) with reservation = 120,000 micros ($0.12):
    // Call 1 fits (0 + 120,000 <= 150,000) and settles 38,400.
    // Call 2 is blocked pre-send (38,400 + 120,000 = 158,400 > 150,000).
    const ledger = createLiveSpendLedger(150_000, 120_000, LIVE_SINGLE_CALL_ABORT_MICROS);

    await dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal);
    expect(postCount).toBe(1);

    await expect(
      dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal),
    ).rejects.toThrow('Live spend cap reached');
    expect(postCount).toBe(1);
    expect(ledger.entries).toHaveLength(2);
    expect(ledger.entries[1]).toMatchObject({ status: 'cap-blocked', dispatch: 'blocked', chargedMicros: 0 });
    const diagnosed = diagnoseSurgicalRejection(item, null, ledger.entries[1]!);
    expect(diagnosed.diagnosis).toMatchObject({ stage: 'budget', reason: 'spend-cap-reached' });
  });

  it('aborts subsequent calls when a single call settles above $0.50', async () => {
    const item = makeRailCase();
    const request = makeGenerativeRequest(item);
    // 100,000 input + 12,000 output? Wait: max output is 4096, thought up to 32768.
    // 100,000 * 1.5 (150,000) + 4,000 * 30 (120,000) + 32,000 * 7.5 (240,000) = 510,000 micros (> $0.50).
    const heavyUsage = {
      total_input_tokens: 100_000,
      total_output_tokens: 4_000,
      total_thought_tokens: 32_000,
      total_tokens: 136_000,
      input_tokens_by_modality: [{ modality: 'image', tokens: 90_000 }, { modality: 'text', tokens: 10_000 }],
      output_tokens_by_modality: [{ modality: 'image', tokens: 4_000 }],
    };
    const { response } = makeCarrierReply(item, request, item.source.data, heavyUsage);
    let postCount = 0;
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') {
        return new Response(JSON.stringify({ models: [{ name: `models/${MODEL}` }] }), { status: 200 });
      }
      postCount++;
      return response();
    });

    const service = createGeminiFullFrameImageService({
      apiKey: SECRET_KEY,
      maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
      fetcher,
    });
    const signal = new AbortController().signal;
    const serviceStatus = await service.status(signal);
    const ledger = createLiveSpendLedger(DEFAULT_LIVE_SPEND_CAP_MICROS);

    await dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal);
    expect(postCount).toBe(1);
    expect(ledger.settledMicros).toBe(510_000);
    expect(ledger.aborted).toBe(true);
    expect(ledger.abortReason).toBe('single-call-overage');

    await expect(
      dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal),
    ).rejects.toThrow('Live spend cap reached');
    expect(postCount).toBe(1);
  });

  it('records sanitized provider errors without exposing credentials and classifies rejection reasons', async () => {
    const item = makeRailCase();
    const request = makeGenerativeRequest(item);
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') {
        return new Response(JSON.stringify({ models: [{ name: `models/${MODEL}` }] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        error: { code: 'invalid_argument', message: `Bad key ${SECRET_KEY} in request` },
      }), { status: 400 });
    });

    const service = createGeminiFullFrameImageService({
      apiKey: SECRET_KEY,
      maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
      fetcher,
    });
    const signal = new AbortController().signal;
    const serviceStatus = await service.status(signal);
    const ledger = createLiveSpendLedger(DEFAULT_LIVE_SPEND_CAP_MICROS);

    await expect(
      dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal),
    ).rejects.toThrow();
    expect(ledger.settledMicros).toBe(0);
    expect(ledger.entries[0]).toMatchObject({ status: 'provider-error', dispatch: 'sent', chargedMicros: 0 });
    expect(JSON.stringify(ledger)).not.toContain(SECRET_KEY);

    const providerDiag = diagnoseSurgicalRejection(item, null, ledger.entries[0]!);
    expect(providerDiag.diagnosis.stage).toBe('provider');

    // Witness diagnosis on a candidate that makes no pixel change from the damaged draft.
    const unchangedCrop: RgbCrop = {
      ...request.rgbCrop,
      data: new Uint8Array(request.rgbCrop.width * request.rgbCrop.height * 4),
    };
    for (let ry = 0; ry < request.rgbCrop.height; ry++) {
      for (let rx = 0; rx < request.rgbCrop.width; rx++) {
        const srcOffset = ((request.rgbCrop.roi.y + ry) * 256 + (request.rgbCrop.roi.x + rx)) * 4;
        unchangedCrop.data.set(item.draft.data.subarray(srcOffset, srcOffset + 4), (ry * request.rgbCrop.width + rx) * 4);
      }
    }
    const witnessDiag = diagnoseSurgicalRejection(item, unchangedCrop, null);
    expect(witnessDiag.diagnosis.stage).toBe('witness');
    expect(witnessDiag.diagnosis.reason).toBe('no-pixel-improved-frozen-witness');
    expect(witnessDiag.diagnosis.rawCandidateInsideMae).toBeGreaterThan(0);
    expect(witnessDiag.diagnosis.checkpointInsideMae).toBeGreaterThan(0);
  });

  it('rejects holdout and heldout development paths before reading or writing', async () => {
    await expect(
      runDamageRepairRehearsal({ bankDirectory: '.tmp/holdout-bank', surgicalMode: 'oracle' }),
    ).rejects.toThrow('development paths only');
    await expect(
      runDamageRepairRehearsal({ bankDirectory: '.tmp/g08live-bank', cropsDir: '.tmp/heldout-crops', surgicalMode: 'oracle' }),
    ).rejects.toThrow('development paths only');
  });
});
