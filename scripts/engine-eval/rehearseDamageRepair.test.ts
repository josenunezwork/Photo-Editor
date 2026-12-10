import { fileURLToPath } from 'node:url';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import * as jpeg from 'jpeg-js';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import * as flowModule from '@/automationRuntime/generalImage/layerProgramFlow';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import type { LayerProgram, PartAtlas, Raster, RgbCrop, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import * as surgeryModule from '@/lib/automation/generalImage/surgicalRepair';
import { synthesizeVerdict } from '@/lib/automation/generalImage/reviewContract';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { downsampleWholePhotoRgba, planWholePhotoScale } from '@/lib/automation/generalImage/wholePhotoScale';
import {
  createGeminiFullFrameImageService,
  GEMINI_IMAGE_MIN_RESERVATION_MICROS,
  selectGeminiFullFramePlan,
} from '../generalImageWorker/geminiImageService';
import { cropGeminiFocusWindow, prepareGeminiFullFrame } from '../generalImageWorker/geminiFrameMapping';
import {
  createHonestMockGeminiSurgicalContext,
  createLiveSpendLedger,
  DEFAULT_LIVE_SPEND_CAP_MICROS,
  diagnoseSurgicalRejection,
  dispatchLiveGeminiSurgicalCrop,
  LIVE_CALL_RESERVATION_MICROS,
  LIVE_SINGLE_CALL_ABORT_MICROS,
  loadDevelopmentContextFrame,
  replayRepairCase,
  runDamageRepairRehearsal,
  synthesizeHonestSurgicalCarrier,
  type DevelopmentContextFrame,
} from './rehearseDamageRepair';

// Development photos are git-ignored: resolve them from this checkout (or GIMPSHOP_PHOTO_ROOT for a lane worktree).
const PHOTO_ROOT = process.env.GIMPSHOP_PHOTO_ROOT ?? fileURLToPath(new URL('../../tests/fixtures/photos', import.meta.url));

const MODEL = 'gemini-nano-banana-3';
const SECRET_KEY = 'AIzaSyFakeTestSecretNeverLogged999';

function makeRailCase(nativeScale = false) {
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
  let errorSum = 0;
  let defectPixels = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const o = p * 4;
      const baseR = 165 + ((x * 7 + y * 13) % 9) - 4;
      const baseG = 168 + ((x * 5 + y * 11) % 9) - 4;
      const baseB = 172 + ((x * 3 + y * 17) % 9) - 4;
      const inRail = Math.abs(y - 128) <= (nativeScale ? 1 : 3);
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
        errorSum += baseR - rgb[0] + baseG - rgb[1] + baseB - rgb[2];
        defectPixels++;
        defect[p] = 255;
        collar[p] = 255;
      } else if (nativeScale && authorized[p] && source[o] === draft[o]) {
        // The native checkpoint retains only changed pixels, including these rail anchors.
        draft[o]! += 1;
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
      insideRgbMae: errorSum / (defectPixels * 3),
      defectPixels,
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

function railContextFrame(): DevelopmentContextFrame {
  // Embed the 256x256 ROI into a 768x768 context frame so cropOnly=true exercises the exact product focus-window path.
  const ctxW = 768, ctxH = 768;
  const ctxData = new Uint8Array(ctxW * ctxH * 4);
  for (let y = 0; y < ctxH; y++) for (let x = 0; x < ctxW; x++) {
    const o = (y * ctxW + x) * 4;
    const inRail = Math.abs(y - (256 + 128)) <= 3;
    const rgb = inRail ? [28, 30, 34] : [165 + ((x * 7 + y * 13) % 9) - 4, 168 + ((x * 5 + y * 11) % 9) - 4, 172 + ((x * 3 + y * 17) % 9) - 4];
    ctxData.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], o);
  }
  return { width: ctxW, height: ctxH, data: ctxData, roiOffsetX: 256, roiOffsetY: 256 };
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
    prompt: paidPatchPrompt({ kind: 'surgical-repair', defectKind: 'broken-rail-or-silhouette', width: roi.width, height: roi.height }),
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
  const plan = selectGeminiFullFramePlan(256, 256, maskRgba, request.prompt, 'auto', 'auto', MODEL, item.source.data, false)!;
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
    expect(sentBodies[0]).not.toContain('broken-rail-or-silhouette');
    expect(sentBodies[0]).toContain('reconstruct the broken crossing rail, divider, or silhouette edge');
    expect(dispatched.entry.surgicalCrop).toMatchObject({
      cropWidth: expect.any(Number),
      cropHeight: expect.any(Number),
      carrierWidth: expect.any(Number),
      carrierHeight: expect.any(Number),
    });
    expect(dispatched.entry.surgicalCrop!.maskAreaFraction).toBeGreaterThan(0);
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

  it('blocks with zero provider calls when the cap is below one call reservation', async () => {
    const item = makeRailCase();
    const request = makeGenerativeRequest(item);
    let postCount = 0;
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') {
        return new Response(JSON.stringify({ models: [{ name: `models/${MODEL}` }] }), { status: 200 });
      }
      postCount++;
      return new Response(JSON.stringify({ status: 'completed' }), { status: 200 });
    });

    const service = createGeminiFullFrameImageService({
      apiKey: SECRET_KEY,
      maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
      fetcher,
    });
    const signal = new AbortController().signal;
    const serviceStatus = await service.status(signal);
    const ledger = createLiveSpendLedger(LIVE_CALL_RESERVATION_MICROS - 1, LIVE_CALL_RESERVATION_MICROS);

    await expect(
      dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal),
    ).rejects.toThrow('Live spend cap reached');
    expect(postCount).toBe(0);
    expect(ledger.settledMicros).toBe(0);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ status: 'cap-blocked', dispatch: 'blocked', chargedMicros: 0 });
  });

  it('stops after exactly N calls under a cap sized for N calls with the ledger matching', async () => {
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
    // Each call settles 38,400 micros with a 120,000-micro reservation.
    // A cap of 200,000 micros admits 3 calls (0+120k, 38.4k+120k, 76.8k+120k <= 200k) and blocks call 4 (115.2k+120k > 200k).
    const ledger = createLiveSpendLedger(200_000, LIVE_CALL_RESERVATION_MICROS, LIVE_SINGLE_CALL_ABORT_MICROS);

    for (let i = 0; i < 3; i++) {
      await dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal);
    }
    expect(postCount).toBe(3);
    expect(ledger.settledMicros).toBe(3 * 38_400);

    await expect(
      dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal),
    ).rejects.toThrow('Live spend cap reached');
    expect(postCount).toBe(3);
    expect(ledger.settledMicros).toBe(3 * 38_400);
    expect(ledger.entries).toHaveLength(4);
    expect(ledger.entries.slice(0, 3).every(entry => entry.status === 'ok' && entry.chargedMicros === 38_400)).toBe(true);
    expect(ledger.entries[3]).toMatchObject({ status: 'cap-blocked', dispatch: 'blocked', chargedMicros: 0 });
    const diagnosed = diagnoseSurgicalRejection(item, null, ledger.entries[3]!);
    expect(diagnosed.diagnosis).toMatchObject({ stage: 'budget', reason: 'spend-cap-reached' });
  });

  it('dispatches surgical cropOnly on full-size photos via runLayerProgramFlow while 256x256 ROIs reject cropOnly', async () => {
    const devPhotoPath = `${PHOTO_ROOT}/stores/eatfishwife.com/fishwife-fish-knife-1.jpg`;
    let working: Raster;
    if (existsSync(devPhotoPath)) {
      const raw = jpeg.decode(readFileSync(devPhotoPath), { useTArray: true });
      const scalePlan = planWholePhotoScale(raw.width, raw.height, { providerTarget: { provider: 'gemini', candidateCount: 1 } })!;
      working = scalePlan.downscaled
        ? { width: scalePlan.requestWidth, height: scalePlan.requestHeight, data: downsampleWholePhotoRgba(raw.data, raw.width, raw.height, scalePlan.requestWidth, scalePlan.requestHeight) }
        : { width: raw.width, height: raw.height, data: new Uint8Array(raw.data) };
    } else {
      const width = 1000;
      const height = 1000;
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        data.set([150 + ((x * 7 + y * 13) % 25), 155 + ((x * 5 + y * 11) % 25), 160 + ((x * 3 + y * 17) % 25), 255], o);
      }
      working = { width, height, data };
    }

    // Confirm 256x256 B04 ROI returns null under cropOnly=true because minWidth (256) equals the ROI edge.
    const smallItem = makeRailCase();
    const smallReq = makeGenerativeRequest(smallItem);
    const smallMask = new Uint8Array(256 * 256 * 4);
    for (let ry = 0; ry < smallReq.rgbCrop.height; ry++) for (let rx = 0; rx < smallReq.rgbCrop.width; rx++) {
      const a = smallReq.alpha[ry * smallReq.rgbCrop.width + rx]!;
      const p = (smallReq.rgbCrop.roi.y + ry) * 256 + (smallReq.rgbCrop.roi.x + rx);
      smallMask.fill(a, p * 4, p * 4 + 4);
    }
    expect(selectGeminiFullFramePlan(256, 256, smallMask, smallReq.prompt, '1K', 'auto', MODEL, smallItem.source.data, true)).toBeNull();

    // Now plant a small occluded broken rail on the full-size working photo and run the product path.
    const cx = Math.floor(working.width / 2);
    const cy = Math.floor(working.height / 2);
    const sourceData = working.data.slice();
    const draftData = working.data.slice();
    const overlay = new Uint8Array(working.width * working.height);
    const authorized = new Uint8Array(working.width * working.height);
    for (let y = cy - 3; y <= cy + 3; y++) for (let x = cx - 90; x < cx + 90; x++) {
      const o = (y * working.width + x) * 4;
      sourceData.set([28, 30, 34, 255], o);
      draftData.set([28, 30, 34, 255], o);
    }
    for (let y = cy - 64; y < cy + 64; y++) for (let x = cx - 68; x < cx + 68; x++) authorized[y * working.width + x] = 255;
    for (let y = cy - 18; y < cy + 18; y++) for (let x = cx - 18; x < cx + 18; x++) {
      const p = y * working.width + x;
      overlay[p] = 255;
      const o = p * 4;
      sourceData[o] = Math.round(sourceData[o]! * 0.4 + 220 * 0.6);
      sourceData[o + 1] = Math.round(sourceData[o + 1]! * 0.4 + 36 * 0.6);
      sourceData[o + 2] = Math.round(sourceData[o + 2]! * 0.4 + 24 * 0.6);
    }
    for (let y = cy - 3; y <= cy + 3; y++) for (let x = cx - 40; x < cx + 40; x++) {
      const dst = (y * working.width + x) * 4;
      const bg = ((cy - 10) * working.width + x) * 4;
      draftData.set(working.data.subarray(bg, bg + 4), dst);
    }

    const size = { width: working.width, height: working.height };
    const sourceRaster: Raster = { ...size, data: sourceData };
    const draftRaster: Raster = { ...size, data: draftData };
    const signal = new AbortController().signal;
    let postCount = 0;
    const seen: { cropOnly: boolean; prompt: string; plan: ReturnType<typeof selectGeminiFullFramePlan> } = { cropOnly: false, prompt: '', plan: null };
    const service = createGeminiFullFrameImageService({
      apiKey: SECRET_KEY,
      maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
      fetcher: async (_url, init) => {
        if (init?.method !== 'POST') {
          return new Response(JSON.stringify({ models: [{ name: `models/${MODEL}` }] }), { status: 200 });
        }
        postCount++;
        return new Response(JSON.stringify({ error: { code: 'invalid_argument', message: 'offline stop' } }), { status: 400 });
      },
    });
    const serviceStatus = await service.status(signal);
    const atlas: PartAtlas = {
      workingSize: size,
      nativeSize: size,
      getMask: (ref, _grid, roi) => ('part' in ref && ref.part === 'target' ? (roi ? projectWriteScope(authorized, size, size, roi) : authorized) : null),
      getMarkCore: (_ref, _grid, roi = { x: 0, y: 0, ...size }) => projectWriteScope(overlay, size, size, roi),
      isReliable: ref => 'part' in ref && ref.part === 'target',
      listPicks: () => [],
      listParts: () => ['target'],
    };
    const program: LayerProgram = {
      programId: 'product-path-full-photo',
      sourceSha256: '0'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'remove-mark', layerId: 'mark', say: 'Remove the printed mark.' }],
      queries: [],
      reframe: null,
      post: [],
      attempts: [],
      pre: [{ id: 'mark', kind: 'patch', where: { part: 'target' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }],
    };
    const runSource: RunSourceFn = (repairSource, crop, alpha, ring, stage) => {
      if ('op' in repairSource && repairSource.op === 'remove-mark') return { ...crop, data: sliceDestinationRoi(draftRaster, crop.roi) };
      if ('generative' in repairSource) {
        return runSourceWithContext(repairSource, crop, alpha, ring, {
          runGenerative: async req => {
            seen.cropOnly = req.cropOnly === true;
            seen.prompt = req.prompt;
            const stageAlpha = new Uint8Array(size.width * size.height);
            for (let ry = 0; ry < req.rgbCrop.height; ry++) {
              stageAlpha.set(req.alpha.subarray(ry * req.rgbCrop.width, (ry + 1) * req.rgbCrop.width), (req.rgbCrop.roi.y + ry) * size.width + req.rgbCrop.roi.x);
            }
            const maskRgba = new Uint8Array(stageAlpha.length * 4);
            for (let i = 0; i < stageAlpha.length; i++) maskRgba.fill(stageAlpha[i]!, i * 4, i * 4 + 4);
            seen.plan = selectGeminiFullFramePlan(size.width, size.height, maskRgba, req.prompt, '1K', 'auto', MODEL, sourceRaster.data, true);
            await service.imageEdit({
              version: GENERAL_IMAGE_PROTOCOL,
              taskId: 'product-path-full-photo',
              intentEpoch: 0,
              prompt: req.prompt,
              source: { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, sourceRaster.data)! },
              mask: { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(size.width, size.height, maskRgba)! },
              cropOnly: true,
              quality: 'low',
              patchKind: req.patchKind,
              maskOrigin: 'engine',
              maxCostMicros: 150_000,
              imageService: serviceStatus,
            }, signal);
            return req.rgbCrop;
          },
        });
      }
      return runSourceWithContext(repairSource, crop, alpha, ring, { fullPhoto: stage?.raster });
    };

    await runLayerProgramFlow({
      programId: program.programId,
      sourceSha256: program.sourceSha256,
      goal: 'Remove the printed mark.',
      existingProgram: program,
      workingSource: sourceRaster,
      nativeSource: sourceRaster,
      scene: {
        working: size, native: size, backdrop: 'uncertain', subject: null, tilt: null,
        corners: [], parts: [], logoReference: false, upscale: false, inpaintDonorAvailable: true,
        markRemoval: true, generativeEditAvailable: true,
      },
      atlas,
      pace: 'until-complete',
      imageServicesAllowed: true,
      sharePreviews: true,
      checkPaidPatchPeople: async () => true,
      rankLayerCandidates: async () => ({ winner: 'B', ranking: ['B', 'A'], reason: 'probe', defectBox: null }),
      competitionConfig: { enabledKinds: { removal: false } },
      writePermissionMask: { alpha: authorized, size },
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal,
      runSource,
      groundQuery: () => ({ kind: 'resolved', id: 'q', reliable: true, box: { left: 0, top: 0, right: 1000, bottom: 1000 } }),
      propose: async () => null,
      review: async () => synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] }),
    });

    expect(seen.cropOnly).toBe(true);
    expect(seen.prompt).not.toContain('broken-rail-or-silhouette');
    expect(seen.prompt).toContain('reconstruct the broken crossing rail, divider, or silhouette edge');
    expect(seen.plan?.focus).not.toBeNull();
    expect(seen.plan?.imageSize).toBe('1K');
    expect(postCount).toBe(1);
  });

  it('aborts subsequent calls when a single call settles above $0.50', async () => {
    const item = makeRailCase();
    const request = makeGenerativeRequest(item);
    // On Nano Banana 3 (input limit 131,072) this usage settles at its real cost: 100,000 input at $1.50, 4,000 image output
    // at $30 and 32,000 thought tokens at $7.50 per million = 510,000 micros (> $0.50).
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
      runDamageRepairRehearsal({ bankDirectory: '.tmp/holdout-bank', surgicalMode: 'mock' }),
    ).rejects.toThrow('development paths only');
    await expect(
      runDamageRepairRehearsal({ bankDirectory: '.tmp/dev-bank', cropsDir: '.tmp/heldout-crops', surgicalMode: 'oracle-upper-bound' }),
    ).rejects.toThrow('development paths only');
    await expect(
      runDamageRepairRehearsal({ bankDirectory: '.tmp/dev-bank', photoRoot: '.tmp/holdout-photos', surgicalMode: 'mock' }),
    ).rejects.toThrow('development paths only');
    await expect(
      loadDevelopmentContextFrame('.tmp/holdout-photos', {
        split: 'test', scale: 'native', photo: 'x.jpg', photo_sha256: '0'.repeat(64), photo_size: [1000, 1000], origin: [100, 100],
      }),
    ).rejects.toThrow('development paths only');
  });

  it('reaches surgical damage repair on the native grid under --native-scale', async () => {
    const spy = vi.spyOn(surgeryModule, 'repairSurgicalDamage');
    try {
      const { row } = await replayRepairCase(makeRailCase(true), false, 'local', undefined, false, null, { nativeScale: true });
      expect(spy.mock.calls.some(([{ source }]) => source.width * source.height > 262_144)).toBe(true);
      expect(row).toMatchObject({
        nativeReached: true,
        keepMatchesPreview: true,
        after: { maxOutsideDelta: 0, maxProtectedDelta: 0, maxAlphaDelta: 0 },
        keep: { maxOutsideDelta: 0, maxProtectedDelta: 0, maxAlphaDelta: 0 },
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('dispatches one crop-only surgical request under --surgical-mock on the native grid', async () => {
    const live = await createHonestMockGeminiSurgicalContext(new AbortController().signal);
    const flow = vi.spyOn(flowModule, 'runLayerProgramFlow');
    try {
      const { row } = await replayRepairCase(makeRailCase(true), false, 'mock', live, false, railContextFrame(), { nativeScale: true });
      expect(row).toMatchObject({ nativeReached: true, oracleCalls: 1 });
      expect(live.ledger.entries).toHaveLength(1);
      expect(live.ledger.entries[0]?.status).toBe('ok');
      // Surgical dispatch arrives with the plain layer id and no override; a whole-layer
      // clean plate needs an override, which the replay cannot score and must hold.
      const allow = flow.mock.calls[0]![0].allowPaidRemoval!;
      const target = { layerId: 'fixture-removal', roi: { x: 0, y: 0, width: 1, height: 1 }, core: new Uint8Array(1), alpha: new Uint8Array(1) };
      expect(allow({ ...target, canOverride: false })).toBe(true);
      expect(allow({ ...target, canOverride: true })).toBe(false);
    } finally {
      flow.mockRestore();
    }
  });

  it('honest mock reads only the dispatched input image, never truth, and detects mark-contaminated inputs', async () => {
    const item = makeRailCase();
    const request = makeGenerativeRequest(item);
    const signal = new AbortController().signal;
    const honestLive = await createHonestMockGeminiSurgicalContext(signal);

    const contextFrame = railContextFrame();

    // 1. Dispatch with post-local-removal checkpoint (mark absent in surround) -> reconstructs dark rail cleanly.
    const fromCheckpoint = await dispatchLiveGeminiSurgicalCrop(item, request, honestLive, signal, item.draft, contextFrame);
    expect(fromCheckpoint.entry.status).toBe('ok');
    // Surgical Goldilocks focus window stays tight (256-384 px when anchors permit, <= 4.0x upscale) instead of diluting tiny defects in 512x512.
    expect(fromCheckpoint.entry.measurements?.cropWidth).toBeGreaterThanOrEqual(256);
    expect(fromCheckpoint.entry.measurements?.cropWidth).toBeLessThan(512);
    expect(fromCheckpoint.entry.measurements?.cropHeight).toBeGreaterThanOrEqual(256);
    expect(fromCheckpoint.entry.measurements?.cropHeight).toBeLessThan(512);
    expect(fromCheckpoint.entry.surgicalCrop).toMatchObject({
      cropWidth: fromCheckpoint.entry.measurements?.cropWidth,
      cropHeight: fromCheckpoint.entry.measurements?.cropHeight,
    });
    expect(fromCheckpoint.entry.surgicalCrop!.maxUpscale).toBeLessThanOrEqual(4);
    expect(fromCheckpoint.entry.surgicalCrop!.exteriorAnchorCount).toBeGreaterThanOrEqual(256);
    expect(fromCheckpoint.entry.surgicalCrop!.focusExteriorShare).toBeGreaterThanOrEqual(0.22);
    expect(fromCheckpoint.entry.surgicalCrop!.maskAreaFraction).toBeGreaterThan(0);

    // 2. Dispatch with mark-contaminated item.source -> honest mock reflects the red mark in the surround,
    // proving it operates on the input image rather than slicing truth.
    const fromMarkedSource = await dispatchLiveGeminiSurgicalCrop(item, request, honestLive, signal, item.source, contextFrame);
    expect(fromMarkedSource.entry.status).toBe('ok');

    // Measure centre of the bridged rail (roi local x=40, y=16 -> global x=128, y=128) and surround mark pixel (x=28, y=4 -> global x=116, y=116).
    const markOff = (4 * request.rgbCrop.width + 28) * 4;
    const railOff = (16 * request.rgbCrop.width + 40) * 4;
    // Surround pixel keeps clean gray in checkpoint dispatch vs red mark tint in marked-source dispatch.
    expect(fromCheckpoint.crop.data[markOff]!).toBeLessThan(180);
    expect(fromMarkedSource.crop.data[markOff]!).toBeGreaterThan(190);
    // Because makeGenerativeRequest masks [98,152) while the rail break spans [85,165), the immediate surround in item.draft
    // is gray (~167); an honest input-only mock MUST return gray rather than slicing item.truth (28).
    expect(fromCheckpoint.crop.data[railOff]!).toBeGreaterThan(140);

    // When the mask covers the full gap [85,165) so intact dark rail ends [28,30,34] sit at x=84 and x=165,
    // the honest mock bridges the dark rail strictly from those unmasked input pixels.
    const fullGapRoi = { x: 75, y: 112, width: 100, height: 32 };
    const fullGapAlpha = new Uint8Array(fullGapRoi.width * fullGapRoi.height);
    for (let ry = 0; ry < fullGapRoi.height; ry++) for (let rx = 0; rx < fullGapRoi.width; rx++) {
      const gx = fullGapRoi.x + rx, gy = fullGapRoi.y + ry;
      if (Math.abs(gy - 128) <= 3 && gx >= 85 && gx < 165) fullGapAlpha[ry * fullGapRoi.width + rx] = 255;
    }
    const fullGapReq = {
      ...request,
      rgbCrop: { width: fullGapRoi.width, height: fullGapRoi.height, roi: fullGapRoi, data: sliceDestinationRoi(item.draft, fullGapRoi) },
      alpha: fullGapAlpha,
      ring: new Uint8Array(fullGapAlpha.length),
    };
    const bridged = await dispatchLiveGeminiSurgicalCrop(item, fullGapReq, honestLive, signal, item.draft, contextFrame);
    const bridgedRailOff = (16 * fullGapRoi.width + 53) * 4;
    expect(bridged.crop.data[bridgedRailOff]!).toBeLessThan(140);
    expect(bridged.crop.data[bridgedRailOff]!).toBeLessThan(fromCheckpoint.crop.data[railOff]! - 30);
    const maskRaster: Raster = {
      width: 16, height: 16,
      data: Uint8Array.from({ length: 16 * 16 * 4 }, (_, i) => {
        const p = Math.floor(i / 4), x = p % 16, y = Math.floor(p / 16);
        return x >= 6 && x < 10 && y >= 6 && y < 10 ? 255 : (i % 4 === 3 ? 255 : 0);
      }),
    };
    const srcA: Raster = {
      width: 16, height: 16,
      data: Uint8Array.from({ length: 16 * 16 * 4 }, (_, i) => i % 4 === 3 ? 255 : 40),
    };
    const outA = synthesizeHonestSurgicalCarrier(srcA, maskRaster);
    expect(outA.data[(8 * 16 + 8) * 4]).toBe(40);
  });

  it('registers shifted and scaled cropOnly surgical replies on real locker context while rejecting rotated replies', async () => {
    const item = makeRailCase();
    const request = makeGenerativeRequest(item);
    // Use the real development locker photo when present; fall back to a deterministic textured frame otherwise.
    const devLockerPath = `${PHOTO_ROOT}/smb/lockers-1000/06-66016TN-A_f.jpg`;
    let ctxData: Uint8Array;
    let ctxW = 1000;
    let ctxH = 1000;
    const offX = 312;
    const offY = 302;
    if (existsSync(devLockerPath)) {
      const decoded = jpeg.decode(readFileSync(devLockerPath), { useTArray: true });
      ctxW = decoded.width;
      ctxH = decoded.height;
      ctxData = new Uint8Array(decoded.data);
    } else {
      // Registration needs aperiodic texture in both axes around the ROI, as the real photo has; a flat or periodic
      // frame lets shift trade against scale. Deterministic value noise (hashed 9 px lattice, bilinear) stands in.
      ctxData = new Uint8Array(ctxW * ctxH * 4);
      const lattice = (gx: number, gy: number) => {
        let h = Math.imul(gx, 374761393) + Math.imul(gy, 668265263) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
      };
      for (let y = 0; y < ctxH; y++) for (let x = 0; x < ctxW; x++) {
        const gx = Math.floor(x / 9), gy = Math.floor(y / 9), fx = x / 9 - gx, fy = y / 9 - gy;
        const n = lattice(gx, gy) * (1 - fx) * (1 - fy) + lattice(gx + 1, gy) * fx * (1 - fy)
          + lattice(gx, gy + 1) * (1 - fx) * fy + lattice(gx + 1, gy + 1) * fx * fy;
        const v = Math.round(60 + 140 * n);
        ctxData.set([v, Math.round(v * 0.93), Math.round(v * 0.81), 255], (y * ctxW + x) * 4);
      }
    }
    const contextFrame: DevelopmentContextFrame = { width: ctxW, height: ctxH, data: ctxData, roiOffsetX: offX, roiOffsetY: offY };
    const frameData = ctxData.slice();
    for (let ry = 0; ry < 256; ry++) {
      frameData.set(item.draft.data.subarray(ry * 256 * 4, (ry + 1) * 256 * 4), ((offY + ry) * ctxW + offX) * 4);
    }
    const maskRgba = new Uint8Array(ctxW * ctxH * 4);
    for (let ry = 0; ry < request.rgbCrop.height; ry++) for (let rx = 0; rx < request.rgbCrop.width; rx++) {
      const a = request.alpha[ry * request.rgbCrop.width + rx]!;
      if (!a) continue;
      const p = (offY + request.rgbCrop.roi.y + ry) * ctxW + (offX + request.rgbCrop.roi.x + rx);
      maskRgba.fill(a, p * 4, p * 4 + 4);
    }
    const plan = selectGeminiFullFramePlan(ctxW, ctxH, maskRgba, request.prompt, '1K', 'auto', MODEL, frameData, true)!;
    expect(plan.focus).not.toBeNull();
    const carrierBase = prepareGeminiFullFrame(cropGeminiFocusWindow(frameData, plan.focus!), plan.mapping);
    const warpCarrier = (dxTarget: number, dyTarget: number, scale: number, angleDeg = 0): Buffer => {
      const cw = plan.canvas.width, ch = plan.canvas.height;
      const out = new Uint8Array(cw * ch * 4);
      const cx = (cw - 1) / 2, cy = (ch - 1) / 2;
      const rad = (angleDeg * Math.PI) / 180;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const rx = (x - cx) / scale, ry = (y - cy) / scale;
        const gx = cx + rx * cos - ry * sin - dxTarget * plan.mapping.scaleX;
        const gy = cy + rx * sin + ry * cos - dyTarget * plan.mapping.scaleY;
        const kx = Math.max(0, Math.min(cw - 1, gx)), ky = Math.max(0, Math.min(ch - 1, gy));
        const x0 = Math.floor(kx), x1 = Math.min(cw - 1, x0 + 1), fx = kx - x0;
        const y0 = Math.floor(ky), y1 = Math.min(ch - 1, y0 + 1), fy = ky - y0;
        const a = (y0 * cw + x0) * 4, b = (y0 * cw + x1) * 4, c = (y1 * cw + x0) * 4, d = (y1 * cw + x1) * 4;
        const dst = (y * cw + x) * 4;
        for (let chIdx = 0; chIdx < 3; chIdx++) {
          out[dst + chIdx] = Math.round(
            carrierBase[a + chIdx]! * (1 - fx) * (1 - fy) + carrierBase[b + chIdx]! * fx * (1 - fy)
            + carrierBase[c + chIdx]! * (1 - fx) * fy + carrierBase[d + chIdx]! * fx * fy,
          );
        }
        out[dst + 3] = 255;
      }
      return jpeg.encode({ width: cw, height: ch, data: out }, 88).data;
    };
    const usage = {
      total_input_tokens: 2200, total_output_tokens: 1120, total_thought_tokens: 0, total_tokens: 3320,
      input_tokens_by_modality: [{ modality: 'image', tokens: 2000 }, { modality: 'text', tokens: 200 }],
      output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }],
    };

    let currentJpeg = warpCarrier(3.5, 2.5, 1.015, 0);
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') {
        return new Response(JSON.stringify({ models: [{ name: `models/${MODEL}` }] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        status: 'completed',
        model: MODEL,
        usage,
        steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: currentJpeg.toString('base64') }] }],
      }), { status: 200 });
    });
    const service = createGeminiFullFrameImageService({ apiKey: SECRET_KEY, maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS, fetcher });
    const signal = new AbortController().signal;
    const serviceStatus = await service.status(signal);
    const ledger = createLiveSpendLedger(DEFAULT_LIVE_SPEND_CAP_MICROS);

    // Shifted + slightly scaled carrier registers cleanly with zero outside-mask changes.
    const registered = await dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal, item.draft, contextFrame);
    expect(registered.entry.status).toBe('ok');
    expect(registered.entry.measurements?.outsideFeatherMaxDelta).toBe(0);
    expect(Math.abs((registered.entry.measurements?.registrationShiftX ?? 0) - 3.5)).toBeLessThanOrEqual(0.5);
    expect(Math.abs((registered.entry.measurements?.registrationShiftY ?? 0) - 2.5)).toBeLessThanOrEqual(0.5);

    // Rotated carrier (2.5 deg) must still be rejected as misaligned-candidate.
    currentJpeg = warpCarrier(0, 0, 1.0, 2.5);
    await expect(
      dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal, item.draft, contextFrame),
    ).rejects.toMatchObject({ reason: 'misaligned-candidate' });
    expect(ledger.entries[1]).toMatchObject({ status: 'provider-error', error: { reason: 'misaligned-candidate' } });
  });

  it('does not auto-retry HTTP 200 empty or invalid response envelopes on cropOnly because HTTP 200 may be billed', async () => {
    const item = makeRailCase();
    const request = makeGenerativeRequest(item);
    const ctxW = 768, ctxH = 768;
    const ctxData = new Uint8Array(ctxW * ctxH * 4).fill(160);
    for (let i = 3; i < ctxData.length; i += 4) ctxData[i] = 255;
    const contextFrame: DevelopmentContextFrame = { width: ctxW, height: ctxH, data: ctxData, roiOffsetX: 256, roiOffsetY: 256 };

    for (const [body, expectedDiagnostic] of [
      [{ status: 'failed', model: MODEL, steps: [] }, 'response-envelope'],
      [{ status: 'completed', model: MODEL, steps: [] }, 'image-count'],
    ] as const) {
      let postCount = 0;
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
        if (init?.method !== 'POST') {
          return new Response(JSON.stringify({ models: [{ name: `models/${MODEL}` }] }), { status: 200 });
        }
        postCount++;
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      });
      const service = createGeminiFullFrameImageService({ apiKey: SECRET_KEY, maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS, fetcher });
      const signal = new AbortController().signal;
      const serviceStatus = await service.status(signal);
      const ledger = createLiveSpendLedger(DEFAULT_LIVE_SPEND_CAP_MICROS);

      await expect(
        dispatchLiveGeminiSurgicalCrop(item, request, { service, serviceStatus, ledger }, signal, item.draft, contextFrame),
      ).rejects.toMatchObject({
        kind: 'invalid',
        dispatch: 'sent',
        diagnostic: { reason: expectedDiagnostic },
      });
      expect(postCount).toBe(1);
      expect(ledger.entries).toHaveLength(1);
      expect(ledger.entries[0]).toMatchObject({
        status: 'provider-error',
        dispatch: 'sent',
        error: { kind: 'invalid', diagnostic: { reason: expectedDiagnostic } },
      });
      const diag = diagnoseSurgicalRejection(item, null, ledger.entries[0]!);
      expect(diag.diagnosis).toMatchObject({ stage: 'provider', reason: expectedDiagnostic });
      expect(JSON.stringify(ledger)).not.toContain(SECRET_KEY);
    }
  });
});
