import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { PAID_PATCH_PROMPT_LIMIT } from '@/lib/automation/generalImage/paidPatchPrompt';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { buildGeminiInteractionsRequestBody, parseGeminiPilotResponse } from '../engine-eval/imggenCoreFlowPilot';
import { encodePngBytes } from '../engine-eval/imageIo';
import { decodePilotCandidateImage } from '../engine-eval/imggenPilotRegistration';
import { maskCrop, outsideWrites } from '../engine-eval/removalMaskAtlas';
import { finishCleanPlate, opaqueCleanPlatePermission, prepareCleanPlate, registerCleanPlate } from './generatedCleanPlate';
import { DRIFT_SKIP_CODE } from '../generalImageWorker/generativeDriftCorrection';
import { createGeminiFrameMapping, prepareGeminiFullFrame } from '../generalImageWorker/geminiFrameMapping';
import { catalogueWriteScope } from './shopReadyRubric';
import { describe } from 'vitest';

let scratch: string;
beforeAll(async () => {
  await mkdir('.tmp', { recursive: true });
  scratch = await mkdtemp(join(process.cwd(), '.tmp', 'clean-plate-test-'));
});
afterAll(async () => { if (scratch) await rm(scratch, { recursive: true, force: true }); });

const ink = { rgb: [215, 30, 80] as const, opacity: 0.7 };

function scene(width: number, height: number) {
  const source: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const permission = new Uint8Array(width * height);
  const protect = permission.slice();
  const sx = width / 421, sy = height / 329;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const px = (x + 0.5) / sx - 0.5, py = (y + 0.5) / sy - 0.5;
    const v = Math.round(py - 100);
    const rail = 106 * Math.exp(-((v + 5) ** 2) / 6)
      - 66 * Math.exp(-((v - 1) ** 2) / 8) + 45 * Math.exp(-((v - 8) ** 2) / 5);
    const tone = Math.round(104 + rail);
    const p = y * width + x;
    const blocked = px >= 90 && px < 151 && py >= 78 && py < 126;
    const protectedPrint = px >= 106 && px < 110 && py >= 101 && py < 107;
    const partial = px >= 142 && px < 144 && py >= 110 && py < 116;
    const transparent = px >= 127 && px < 130 && py >= 106 && py < 111;
    const touching = px >= 151 && px < 160 && py >= 119 && py < 130;
    protect[p] = protectedPrint ? 255 : 0;
    permission[p] = blocked && !protectedPrint ? partial ? 127 : 255 : 0;
    source.data.set(blocked || touching ? [...ink.rgb, transparent ? 122 : 255] : [tone, tone + 4, tone - 6, 255], p * 4);
  }
  return { source, permission, protect };
}

it('runs the production Gemini envelope through G01 and all finish stages, with both grids scope-locked', async () => {
  const work = scene(421, 329), native = scene(703, 504);
  const plan = prepareCleanPlate(native.source, native.permission, { protectedPixels: native.protect })!;
  expect(plan.roi.width * plan.roi.height).toBeLessThan(native.source.width * native.source.height / 3);
  expect(plan.roi.x).toBeGreaterThan(0);
  const body = JSON.parse(buildGeminiInteractionsRequestBody(plan.payload));
  expect(body).toMatchObject({ store: false, tools: [], response_format: { type: 'image', image_size: '1K' } });
  expect(body.input.map((part: { type: string }) => part.type)).toEqual(['text', 'text', 'image', 'text', 'image']);
  expect(body.input[0].text).toBe(plan.payload.prompt);
  expect(plan.payload.prompt).toMatch(new RegExp(`^Edit Image 1 in place to return the ${plan.payload.carrierWidth}x${plan.payload.carrierHeight} px`, 'u'));
  expect(plan.payload.prompt).toContain('untinted factory finish continuing unbroken where the marking was');
  expect(plan.payload.prompt).not.toMatch(/lettering|labels|moulding/u);
  expect(plan.payload.prompt).toContain('brightness, contrast, and white balance');
  expect(plan.payload.prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
  const sourceCarrier = PNG.sync.read(Buffer.from(plan.payload.sourcePngBase64, 'base64'));
  const maskCarrier = PNG.sync.read(Buffer.from(plan.payload.maskPngBase64, 'base64'));
  const returned: Raster = { width: plan.payload.carrierWidth, height: plan.payload.carrierHeight,
    data: new Uint8Array(sourceCarrier.data) };
  for (let offset = 0; offset < returned.data.length; offset += 4) {
    if (maskCarrier.data[offset]!) returned.data.set([123, 108, 111, 255], offset);
  }
  const response = parseGeminiPilotResponse(plan.payload, { steps: [{ type: 'model_output',
    content: [{ type: 'image', mime_type: 'image/png', data: Buffer.from(encodePngBytes(returned)).toString('base64') }] }],
  usage: { total_input_tokens: 700, total_output_tokens: 1120,
    input_tokens_by_modality: [{ modality: 'image', tokens: 600 }],
    output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }] } });
  expect(response).toMatchObject({ ok: true, costStatus: 'actual', chargedMicros: 34_650 });
  const decoded = await decodePilotCandidateImage(Buffer.from(response.imageBase64!, 'base64'), response.mimeType!);
  const registered = registerCleanPlate(native.source, plan, decoded);
  expect(registered.registration.anchorCount).toBeGreaterThan(0);
  const roi = { x: 36, y: 24, width: 360, height: 294 };
  const workPermission = opaqueCleanPlatePermission(work.source, work.permission);
  const alpha = maskCrop(workPermission, work.source.width, roi);
  const matte: ResolvedMatte = { roi, alpha, band: new Uint8Array(alpha.length), reliable: true, edge: 'bounded' };
  const working = { ...work.source, data: downsampleWholePhotoRgba(native.source.data, native.source.width,
    native.source.height, work.source.width, work.source.height) };
  const result = await finishCleanPlate({ native: native.source, working, draft: registered.draft, matte, ink,
    nativePermission: native.permission, workingPermission: workPermission, nativeProtected: native.protect, workingProtected: work.protect });
  expect(result.metrics.gridsFinished).toBe(2);
  expect(result.metrics.shopReady).toMatchObject({
    preview: { reached: 1, final: { outsideWrites: 0, alphaChanges: 0 } },
    native: { reached: 1, final: { outsideWrites: 0, alphaChanges: 0 } },
  });
  expect(result.metrics.rail.fitCalls).toBeGreaterThan(0);
  expect(result.metrics.rail.crossingsExtruded).toBeGreaterThan(0);
  expect(result.metrics.ghost.entered).toBe(1);
  expect(result.metrics.b13?.boundarySamples).toBeGreaterThan(0);
  expect(outsideWrites(working, result.preview, workPermission)).toBe(0);
  for (const draft of [...Object.values(result.stages), result.native]) {
    expect(outsideWrites(native.source, draft, plan.mask)).toBe(0);
    expect(draft.data.filter((_, p) => p % 4 === 3)).toEqual(native.source.data.filter((_, p) => p % 4 === 3));
  }
  const rail = result.stages.rail.data;
  const plate = result.stages.plate.data;
  const resultNative = result.native.data;
  let railPixels = 0;
  for (let p = 0; p < rail.length; p += 4) {
    if (rail[p] === plate[p] && rail[p + 1] === plate[p + 1] && rail[p + 2] === plate[p + 2]) continue;
    railPixels++;
    expect(resultNative.subarray(p, p + 4)).toEqual(rail.subarray(p, p + 4));
  }
  expect(railPixels).toBeGreaterThan(0);
  expect(prepareCleanPlate(native.source, new Uint8Array(native.permission.length))).toBeUndefined();
}, 180_000);

it('corrects a measured exposure shift on a glyph-shaped patch from a JPEG before paste', async () => {
  const { width, height } = { width: 413, height: 319 };
  const source = { width, height, data: new Uint8Array(width * height * 4) };
  const truth = { ...source, data: source.data.slice() };
  const permission = new Uint8Array(width * height), protectedPixels = permission.slice();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    const label = x >= 184 && x < 195 && y >= 161 && y < 178;
    const glyph = x >= 139 && x < 216 && y >= 132 && y < 208
      && (x < 175 || (x >= 175 && y >= 151 && y < 188));
    const level = 120 + Math.round(4 * Math.sin(y / 19) + 3 * Math.sin(x / 21));
    truth.data.set(label ? [37, 37, 37, 255] : [level, level, level, 255], 4 * p);
    source.data.set(glyph && !label ? [...ink.rgb, 255] : truth.data.subarray(4 * p, 4 * p + 4), 4 * p);
    permission[p] = glyph ? 255 : 0;
    protectedPixels[p] = label ? 255 : 0;
  }
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  const clean = prepareCleanPlate(truth, permission, { protectedPixels })!;
  const mapping = createGeminiFrameMapping(clean.reference.width, clean.reference.height, clean.payload.carrierWidth, clean.payload.carrierHeight)!;
  const carrier = prepareGeminiFullFrame(clean.reference.data, mapping);
  const maskCarrier = PNG.sync.read(Buffer.from(plan.payload.maskPngBase64, 'base64')).data;
  const jpegReturn = async (shift: number, shiftInterior = true) => {
    const data = carrier.map((value, i) => i % 4 === 3 || (!shiftInterior && maskCarrier[i]) ? value : value + shift);
    const { data: bytes } = jpeg.encode({ data, width: clean.payload.carrierWidth, height: clean.payload.carrierHeight }, 99);
    return decodePilotCandidateImage(Buffer.from(bytes), 'image/jpeg');
  };
  const corrected = registerCleanPlate(source, plan, await jpegReturn(8));
  const control = registerCleanPlate(source, plan, await jpegReturn(0));
  const exteriorOnly = registerCleanPlate(source, plan, await jpegReturn(8, false));
  expect(corrected.drift.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
  expect(corrected.drift.appliedToPlate).toBe(true);
  expect(corrected.drift.driftCalibrationPixels).toBeGreaterThan(5_000);
  expect(control.drift.driftSkipCode).toBe(DRIFT_SKIP_CODE.noGain);
  expect(exteriorOnly.drift.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
  expect(exteriorOnly.drift.appliedToPlate).toBe(false);
  for (const { draft } of [corrected, control, exteriorOnly]) {
    expect(catalogueWriteScope({ source, draft, permission, protectedPixels })).toEqual({ outsideWrites: 0, alphaChanges: 0 });
  }
  let error = 0, exteriorOnlyError = 0, samples = 0;
  for (let y = 158; y < 181; y++) for (let x = 151; x < 170; x++) {
    const p = (y * width + x) * 4;
    error += Math.abs(corrected.draft.data[p]! - truth.data[p]!);
    exteriorOnlyError += Math.abs(exteriorOnly.draft.data[p]! - truth.data[p]!);
    samples++;
  }
  expect(error / samples).toBeLessThan(1);
  expect(exteriorOnlyError / samples).toBeLessThan(1);
  console.info(`Clean-plate JPEG registerCleanPlate reached=3 applied=1 worse-seam=1 calibration=${corrected.drift.driftCalibrationPixels} planted glyph luma MAE=${(error / samples).toFixed(2)}`);
}, 180_000);

describe('generatedCleanPlate.hardMask', () => {
  /** A grey panel with fine grain and a red mark; `paint` adds whatever the case needs before the plate is planned. */
  function photo(width: number, height: number, mark: { x: number; y: number; width: number; height: number },
    paint?: (set: (x: number, y: number, rgba: readonly number[]) => void) => void) {
    const source: Raster = { width, height, data: new Uint8Array(width * height * 4) };
    const clean: Raster = { width, height, data: new Uint8Array(width * height * 4) };
    const permission = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const tone = 168 + ((x * 7 + y * 13) % 5);
      source.data.set([tone, tone, tone, 255], (y * width + x) * 4);
    }
    paint?.((x, y, rgba) => source.data.set(rgba, (y * width + x) * 4));
    clean.data.set(source.data);
    for (let y = mark.y; y < mark.y + mark.height; y++) for (let x = mark.x; x < mark.x + mark.width; x++) {
      source.data.set([214, 32, 44, 255], (y * width + x) * 4);
      permission[y * width + x] = 255;
    }
    return { source, clean, permission };
  }
  const mark = { x: 380, y: 300, width: 140, height: 44 };

  describe('clean plate on the Nano Banana 3 hard mask', () => {

    it('keeps the earlier 2.1 envelope request, unchanged, when asked and whenever the hard mask cannot take the plate', () => {
      const forced = (() => { const { source, permission } = photo(900, 700, mark); return prepareCleanPlate(source, permission, { route: 'envelope' })!; })();
      expect(forced).toMatchObject({ route: 'envelope', envelopeReason: 'forced', payload: { model: 'gemini-nano-banana-2.1' } });
      expect(forced.payload.hardMask).toBeUndefined();
      const body = JSON.parse(buildGeminiInteractionsRequestBody(forced.payload)) as {
        input: { annotations?: unknown }[]; generation_config: Record<string, unknown>; response_format: Record<string, unknown> };
      expect(body.generation_config).toEqual({ max_output_tokens: 3072, thinking_level: 'minimal', tool_choice: 'none' });
      expect(body.response_format).toMatchObject({ mime_type: 'image/jpeg', aspect_ratio: forced.payload.ratio });
      expect(body.input.some(part => part.annotations !== undefined)).toBe(false);

      const cases = [
        ['no-hard-mask-window', photo(480, 400, { x: 200, y: 180, width: 80, height: 30 })],
        ['crop-over-half-the-photo', photo(512, 512, { x: 200, y: 240, width: 80, height: 30 })],
        // A 512 px window on a 700 x 520 photo is 72% of it: most of the photo, not a crop.
        ['crop-over-half-the-photo', photo(700, 520, { x: 300, y: 240, width: 80, height: 30 })],
        ['crop-over-one-megapixel', photo(1600, 1400, { x: 200, y: 200, width: 900, height: 800 })],
        ['no-hard-mask-window', photo(900, 700, mark, set => set(mark.x - 90, mark.y + 20, [170, 170, 170, 120]))],
        // A bounded brown block that touches the mark's right edge: the mask boundary would cut it.
        ['neighbour-touches-mark', photo(900, 700, mark, set => {
          for (let y = mark.y - 30; y < mark.y + mark.height + 30; y++) for (let x = mark.x + mark.width; x < mark.x + mark.width + 90; x++) set(x, y, [96, 58, 30, 255]);
        })],
      ] as const;
      for (const [reason, { source, permission }] of cases) {
        const plan = prepareCleanPlate(source, permission)!;
        expect(plan, reason).toMatchObject({ route: 'envelope', envelopeReason: reason, payload: { model: 'gemini-nano-banana-2.1' } });
        // The fallback is the forced envelope itself, byte for byte.
        const same = prepareCleanPlate(source, permission, { route: 'envelope' })!;
        expect(plan.payload).toEqual(same.payload);
        expect(plan.quote).toBe(same.quote);
      }
    });
  });
});
