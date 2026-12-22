import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi, afterEach } from 'vitest';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { PAID_PATCH_PROMPT_LIMIT } from '@/lib/automation/generalImage/paidPatchPrompt';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import {
  buildAiKeysCommand,
  buildGeminiInteractionsRequestBody,
  parseGeminiPilotResponse,
  type SingleCallPayload,
  type SingleCallReply,
} from '../engine-eval/imggenCoreFlowPilot';
import { encodePngBytes } from '../engine-eval/imageIo';
import { decodePilotCandidateImage } from '../engine-eval/imggenPilotRegistration';
import { maskCrop, outsideWrites } from '../engine-eval/removalMaskAtlas';
import {
  CLEAN_PLATE_MAX_REGISTRATION_LOSS,
  CleanPlateMisalignedError,
  finishCleanPlate,
  opaqueCleanPlatePermission,
  prepareCleanPlate,
  registerCleanPlate,
  selectCleanPlateSamePhotoReference,
  CleanPlateHallucinationError,
  CLEAN_PLATE_HARD_MASK_MODEL,
} from './generatedCleanPlate';
import { GEMINI_SAME_PHOTO_REFERENCE_LABEL, verifySamePhotoReferenceAgainstSource } from '../generalImageWorker/geminiSelectedReferenceContext';
import { geminiRegionalPromptBytes } from '../generalImageWorker/geminiEditInput';
import { geminiRegionalLowCostBound } from '../generalImageWorker/imagePrices';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { assertPilotReview, dispatchFeasibleCleanPlate, runGeneratedCleanPlate } from './generatedCleanPlateCli';
import { classifyPatchFeasibility } from '@/lib/automation/generalImage/feasibilityClassifier';
import { cleanPlateDigest, encodeCleanPlateReviewPng, keepCleanPlateFiles } from './generatedCleanPlateReview';
import { cleanPlateSpendCap, openCleanPlateLedger } from './generatedCleanPlateSpend';
import { DRIFT_SKIP_CODE } from '../generalImageWorker/generativeDriftCorrection';
import { createGeminiFrameMapping, prepareGeminiFullFrame } from '../generalImageWorker/geminiFrameMapping';
import { catalogueWriteScope } from './shopReadyRubric';
import { describe } from 'vitest';
import { buildBatchGenerateContentRequest } from '../generalImageWorker/geminiBatchImageService';

let scratch: string;
beforeAll(async () => {
  await mkdir('.tmp', { recursive: true });
  scratch = await mkdtemp(join(process.cwd(), '.tmp', 'clean-plate-test-'));
});
afterAll(async () => { if (scratch) await rm(scratch, { recursive: true, force: true }); });

const ink = { rgb: [215, 30, 80] as const, opacity: 0.7 };
const id = (n: number) => 'v2-catalogue-mask-' + String(n).padStart(4, '0');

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
}, 20_000);

it('adds two native pixels of shadow fringe only where opaque permission allows it', () => {
  const { source } = scene(431, 329);
  const width = source.width;
  const permission = new Uint8Array(width * source.height);
  const footprint = permission.slice(), protectedPixels = permission.slice();
  const seed = 170 * width + 100;
  footprint[seed] = 128;
  permission.fill(255, seed, seed + 4);
  permission[seed - 1] = 255;
  protectedPixels[seed - 1] = 255;
  permission[seed + width] = 127;
  permission[seed - width] = 255;
  source.data[(seed - width) * 4 + 3] = 254;
  const plan = prepareCleanPlate(source, permission, { footprint, protectedPixels })!;
  expect(plan.roi).toEqual({ x: 20, y: 90, width: 163, height: 161 });
  expect(plan.mask.reduce((sum, value) => sum + value / 255, 0)).toBe(3);
  expect(plan.mask.subarray(seed - 2, seed + 5)).toEqual(Uint8Array.of(0, 0, 255, 255, 255, 0, 0));
  expect(plan.mask[seed - width]).toBe(0);
  expect(plan.mask[seed + width]).toBe(0);
  const guide = PNG.sync.read(Buffer.from(plan.payload.maskPngBase64, 'base64'));
  expect(guide.data.every((value, i) => i % 4 === 3 ? value === 255 : value === 0 || value === 255)).toBe(true);
  expect(guide.data.some((value, i) => i % 4 === 0 && value === 255)).toBe(true);
  const wide = permission.slice();
  wide.fill(255, 4 * width + 2, 4 * width + 369);
  expect(prepareCleanPlate(source, wide)?.roi).toEqual({ x: 0, y: 0, width: 431, height: 282 });
});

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
}, 20_000);

it('requires an explicit cap and uses only the Gemini keys route', async () => {
  for (const raw of [undefined, '0', '3.000001', 'Infinity', '1e-1']) expect(() => cleanPlateSpendCap(raw)).toThrow();
  expect(cleanPlateSpendCap('3.00')).toBe(3_000_000);
  await expect(runGeneratedCleanPlate(['--generated-clean-plate=pilot'])).rejects.toThrow('spend-cap');
  const spec = buildAiKeysCommand('gemini', '/test/pilot.ts', '/test');
  expect(spec.executable).toBe(['/test', '.config', 'ai-keys', 'session-node'].join('/'));
  expect(spec.args.slice(1, 7)).toEqual(['run', '--profile', 'photo-editor', '--aliases', 'gemini', '--']);
});

it('fsyncs one hold before dispatch and prevents another call across a reopened ledger at the cap', async () => {
  const path = join(scratch, 'balance.jsonl');
  const ledger = await openCleanPlateLedger(path, 100_000);
  const fixture = scene(421, 329);
  const payload = prepareCleanPlate(fixture.source, fixture.permission)!.payload;
  const call = vi.fn(async () => {
    const rows = (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(rows).toEqual([expect.objectContaining({ event: 'reserved', micros: 70_000 })]);
    return { ok: false, chargedMicros: 50_000, costStatus: 'actual' as const };
  });
  try {
    expect(await ledger.generate(id(1), 70_000, payload, call)).toMatchObject({ micros: 50_000, status: 'actual' });
  } finally {
    await ledger.close();
  }
  const reopened = await openCleanPlateLedger(path, 100_000);
  try {
    expect(await reopened.generate(id(2), 50_001, payload, call)).toBeNull();
    expect(await reopened.generate(id(1), 40_000, payload, call)).toBeNull();
    expect(call).toHaveBeenCalledTimes(1);
    expect(reopened.snapshot()).toMatchObject({ settledMicros: 50_000, openReservedMicros: 0, attempted: 1 });
  } finally {
    await reopened.close();
  }
  await expect(openCleanPlateLedger(path, 100_001)).rejects.toThrow('changed cap');
});

it('will not dispatch after an unresolved reservation, unknown transport or single-call overage', async () => {
  const fixture = scene(421, 329);
  const payload = prepareCleanPlate(fixture.source, fixture.permission)!.payload;
  const dispatch = vi.fn(async () => { throw new Error('Transport failed after dispatch.'); });
  const stuck = join(scratch, 'interrupted.jsonl');
  await writeFile(stuck, JSON.stringify({ event: 'reserved', id: id(1), micros: 100_000, spendCapMicros: 3_000_000 }) + '\n');
  for (const [path, quote, attempt] of [
    [stuck, 100_000, false], [join(scratch, 'unknown.jsonl'), 100_000, true],
    [join(scratch, 'overage.jsonl'), 100_000, true],
  ] as const) {
    const ledger = await openCleanPlateLedger(path, 3_000_000);
    try {
      if (attempt) {
        const send = path.endsWith('overage.jsonl')
          ? async () => ({ ok: false, chargedMicros: 500_001, costStatus: 'actual' as const }) : dispatch;
        await ledger.generate(id(1), quote, payload, send);
        expect(ledger.snapshot().stopped).toBe(true);
      } else {
        expect(ledger.snapshot().openReservedMicros).toBe(100_000);
      }
      expect(await ledger.generate(id(2), 1, payload, dispatch)).toBeNull();
    } finally {
      await ledger.close();
    }
  }
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it('binds all eight review decisions to the exact candidate and admits continuation at two accepts', async () => {
  const ids = Array.from({ length: 8 }, (_, i) => id(i));
  const cases = ids.map((value, i) => ({ id: value, outcome: 'rendered' as const, nativeSha256: String(i),
    inputSha256: '', permissionSha256: '', chargedMicros: 0, bound: 'actual', durationMs: 0 }));
  const rows = cases.map((row, i) => ({ id: row.id, sha256: row.nativeSha256, shopReady: i < 2, note: 'Reviewed native crops.' }));
  await expect(assertPilotReview(cases, rows, ids)).resolves.toBeUndefined();
  await expect(assertPilotReview(cases, rows.slice(1), ids)).rejects.toThrow('all eight');
  await expect(assertPilotReview(cases, rows.map((row, i) => ({ ...row, shopReady: i === 0 })), ids)).rejects.toThrow('Fewer than two');
  await expect(assertPilotReview(cases, rows.map(row => ({ ...row, sha256: 'changed' })), ids)).rejects.toThrow('disagrees');
});

it('writes no ledger entries for a Class H clean plate and admits the following feasible row', async () => {
  const { source, permission } = scene(421, 329);
  const payload = prepareCleanPlate(source, permission)!.payload;
  const path = join(scratch, 'feasibility-ledger.jsonl');
  const ledger = await openCleanPlateLedger(path, 100_000);
  const provider = vi.fn(async () => ({ ok: false, chargedMicros: 47_000, costStatus: 'actual' as const }));
  const generate = vi.fn((caseId: string) => ledger.generate(caseId, 50_000, payload, provider));
  try {
    const blocked = classifyPatchFeasibility({ sourceLongest: 360, enlargement: 3 });
    await expect(dispatchFeasibleCleanPlate(blocked, () => generate(id(1)))).resolves.toEqual({ kind: 'needs-clean-source' });
    expect(generate).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
    expect(await readFile(path, 'utf8')).toBe('');
    expect(ledger.snapshot()).toMatchObject({ attempted: 0, openReservedMicros: 0, settledMicros: 0 });
    const feasible = classifyPatchFeasibility({ sourceLongest: 900 });
    await expect(dispatchFeasibleCleanPlate(feasible, () => generate(id(2))))
      .resolves.toMatchObject({ kind: 'admitted', call: { micros: 47_000 } });
    expect(provider).toHaveBeenCalledOnce();
    expect(ledger.snapshot()).toMatchObject({ attempted: 1, openReservedMicros: 0, settledMicros: 47_000 });
    console.info('Clean-plate feasibility reached=2 classP=1 classE=0 classH=1 Class H reservations=0');
  } finally {
    await ledger.close();
  }
});

it('publishes only the audited native PNG and preserves its ICC bytes', async () => {
  const source: Raster = { width: 2, height: 1, data: Uint8Array.of(5, 4, 3, 255, 1, 2, 3, 255) };
  const good = { ...source, data: Uint8Array.of(34, 35, 36, 255, 1, 2, 3, 255) };
  const bad = { ...source, data: Uint8Array.of(34, 35, 36, 255, 99, 2, 3, 255) };
  const profile = srgbIccProfile();
  const paths = { input: join(scratch, 'input.png'), permission: join(scratch, 'permission.bin'),
    draft: join(scratch, 'draft.png'), output: join(scratch, 'kept.png') };
  const base = encodePngBytes(source), permission = Uint8Array.of(255, 0);
  const goodBytes = await encodeCleanPlateReviewPng(good, profile);
  const badBytes = encodePngBytes(bad);
  const receipt = { inputSha256: cleanPlateDigest(base), permissionSha256: cleanPlateDigest(permission) };
  await writeFile(paths.input, base);
  await writeFile(paths.permission, permission);
  await writeFile(paths.draft, badBytes);
  await expect(keepCleanPlateFiles(paths, { ...receipt, nativeSha256: cleanPlateDigest(badBytes) })).rejects.toThrow('outside');
  await expect(readFile(paths.output)).rejects.toMatchObject({ code: 'ENOENT' });
  await writeFile(paths.draft, goodBytes);
  await keepCleanPlateFiles(paths, { ...receipt, nativeSha256: cleanPlateDigest(goodBytes) });
  const kept = await readFile(paths.output);
  expect(kept.equals(Buffer.from(goodBytes))).toBe(true);
  expect(extractColorProfileFromBytes(kept).data).toEqual(profile);
});

it('selects the nearest undamaged donor bay crop as Image 3 for stacked red artwork and prices it inside the regional bound', () => {
  const width = 640, height = 640;
  const source: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const permission = new Uint8Array(width * height);
  // 2x2 repeating cabinet bays on a white studio backdrop: vertical dividers, horizontal rails, locks, and rivets.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const inProduct = x >= 60 && x < 580 && y >= 60 && y < 580;
      if (!inProduct) {
        source.data.set([252, 252, 252, 255], p * 4);
        continue;
      }
      const bx = (x - 60) % 260;
      const by = (y - 60) % 260;
      const seam = bx < 6 || bx >= 254 || by < 6 || by >= 254;
      const lock = bx >= 190 && bx < 218 && by >= 112 && by < 148;
      const rivet = (Math.hypot(bx - 36, by - 36) < 7) || (Math.hypot(bx - 36, by - 224) < 7)
        || (Math.hypot(bx - 224, by - 36) < 7) || (Math.hypot(bx - 224, by - 224) < 7);
      const tone = seam ? 64 : lock ? 42 : rivet ? 210 : 128 + ((x + y) % 5);
      source.data.set([tone, tone + 2, tone - 3, 255], p * 4);
      // Stacked red promotional artwork over the top-left bay (160x140 compact block).
      if (x >= 100 && x < 260 && y >= 110 && y < 250) {
        permission[p] = 255;
        source.data.set([ink.rgb[0], ink.rgb[1], ink.rgb[2], 255], p * 4);
      }
    }
  }
  const plan = prepareCleanPlate(source, permission)!;
  expect(plan.samePhotoReference).toBeDefined();
  const ref = plan.samePhotoReference!;
  expect(ref.width).toBeLessThanOrEqual(256);
  expect(ref.height).toBeLessThanOrEqual(256);
  expect(ref.rect.x + ref.rect.width).toBeLessThanOrEqual(width);
  expect(ref.rect.y + ref.rect.height).toBeLessThanOrEqual(height);
  // Donor crop must contain zero masked/permission pixels (strictly undamaged).
  let maskedOverlap = 0;
  for (let y = ref.rect.y; y < ref.rect.y + ref.rect.height; y += 1) {
    for (let x = ref.rect.x; x < ref.rect.x + ref.rect.width; x += 1) {
      if (permission[y * width + x]) maskedOverlap += 1;
    }
  }
  expect(maskedOverlap).toBe(0);
  // Cryptographic binding against source must verify cleanly.
  const pngDecoded = PNG.sync.read(Buffer.from(ref.pngBase64, 'base64'));
  const verified = verifySamePhotoReferenceAgainstSource(
    {
      rect: ref.rect,
      asset: {
        id: 'donor-bay',
        name: 'donor.png',
        role: 'reference',
        ...encodeGeneralImagePixels(pngDecoded.width, pngDecoded.height, new Uint8Array(pngDecoded.data))!,
      },
      sourcePixelSha256: ref.sourcePixelSha256,
      pixelSha256: ref.pixelSha256,
    },
    width,
    height,
    source.data,
  );
  expect(verified).not.toBeNull();

  // Interactions payload attaches Image 3 with the compact 1-line label and prices it inside the regional bound.
  const body = JSON.parse(buildGeminiInteractionsRequestBody(plan.payload)) as {
    input: Array<{ type: string; text?: string; data?: string }>;
    generation_config: { thinking_level: string; max_output_tokens: number };
  };
  expect(body.input.map(part => part.type)).toEqual(['text', 'text', 'image', 'text', 'image', 'text', 'image']);
  expect(body.input[0]?.text).toBe(plan.payload.prompt);
  expect(body.input[5]?.text).toBe(`Image 3: ${GEMINI_SAME_PHOTO_REFERENCE_LABEL}`);
  expect(body.input[6]?.data).toBe(ref.pngBase64);
  expect(body.generation_config).toMatchObject({ thinking_level: 'minimal', max_output_tokens: 3072 });
  expect(plan.payload.prompt).toContain('matching Image 3');
  expect(plan.payload.prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
  const expectedQuote = geminiRegionalLowCostBound(
    plan.payload.model,
    plan.payload.carrierWidth,
    plan.payload.carrierHeight,
    geminiRegionalPromptBytes(plan.payload.carrierWidth, plan.payload.carrierHeight, plan.payload.prompt, [GEMINI_SAME_PHOTO_REFERENCE_LABEL]),
    'minimal',
    1,
  )!;
  expect(plan.quote).toBe(expectedQuote);
  expect(plan.quote).toBeLessThanOrEqual(150_000);
  expect(parseGeminiPilotResponse(plan.payload, {})).toMatchObject({ chargedMicros: plan.quote, costStatus: 'upper-bound' });

  // Tampered or oversized same-photo reference payload is rejected fail-closed by the wire builder.
  expect(() => buildGeminiInteractionsRequestBody({
    ...plan.payload,
    samePhotoReference: { ...ref, sourcePixelSha256: 'not-a-sha256' },
  })).toThrow('not admitted');
  expect(() => buildGeminiInteractionsRequestBody({
    ...plan.payload,
    samePhotoReference: { ...ref, width: 257 },
  })).toThrow('not admitted');

  // When no undamaged bay exists outside the edit mask, selector cleanly returns undefined.
  const allBlocked = new Uint8Array(width * height).fill(255);
  expect(selectCleanPlateSamePhotoReference(source, allBlocked, allBlocked, { x: 100, y: 110, width: 160, height: 140 })).toBeUndefined();
});

it('replays the ab3 cap-402892 ledger sequence so 0534 no-image actual settlement admits 0291 without cap-stop, while malformed usage keeps the quote', async () => {
  const { source, permission } = scene(421, 329);
  const payload = prepareCleanPlate(source, permission)!.payload;
  const quote = 136_779;
  const cap = 402_892;

  const path = join(scratch, 'ab3-settled-actual.jsonl');
  const ledger = await openCleanPlateLedger(path, cap);
  try {
    for (const [caseNum, settled] of [[83, 54_267], [180, 51_357], [131, 54_867], [486, 53_757]] as const) {
      const res = await ledger.generate(id(caseNum), quote, payload, async () => ({
        ok: true, mimeType: 'image/png', imageBase64: payload.sourcePngBase64, chargedMicros: settled, costStatus: 'actual',
      }));
      expect(res).toMatchObject({ micros: settled, status: 'actual' });
    }
    // 0534 returned HTTP 200 without steps and with usage {in: 3558, out: 907} -> settles at 32,547 (not 136,779).
    const reply0534 = parseGeminiPilotResponse(payload, {
      status: 'completed',
      model: payload.model,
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
    expect(reply0534).toMatchObject({ ok: false, costStatus: 'actual', chargedMicros: 32_547, errorReason: 'gemini-invalid-envelope' });
    const res0534 = await ledger.generate(id(534), quote, payload, async () => reply0534);
    expect(res0534).toMatchObject({ micros: 32_547, status: 'actual' });
    expect(ledger.snapshot().settledMicros).toBe(54_267 + 51_357 + 54_867 + 53_757 + 32_547);

    // 0291 now fits inside cap 402,892 (246,795 + 136,779 = 383,574 <= 402,892) instead of cap-stopping.
    const res0291 = await ledger.generate(id(291), quote, payload, async () => ({
      ok: true, mimeType: 'image/png', imageBase64: payload.sourcePngBase64, chargedMicros: 52_000, costStatus: 'actual',
    }));
    expect(res0291).not.toBeNull();
    expect(res0291).toMatchObject({ micros: 52_000, status: 'actual' });
    expect(ledger.snapshot()).toMatchObject({ attempted: 6, stopped: false, settledMicros: 298_795 });
  } finally {
    await ledger.close();
  }

  // Fail-closed: malformed usage on 0534 keeps the full quote (136,779) and cap-stops 0291; zero actual charge also fails closed.
  const failClosedPath = join(scratch, 'ab3-malformed-failclosed.jsonl');
  const failClosedLedger = await openCleanPlateLedger(failClosedPath, cap);
  try {
    for (const [caseNum, settled] of [[83, 54_267], [180, 51_357], [131, 54_867], [486, 53_757]] as const) {
      await failClosedLedger.generate(id(caseNum), quote, payload, async () => ({
        ok: true, mimeType: 'image/png', imageBase64: payload.sourcePngBase64, chargedMicros: settled, costStatus: 'actual',
      }));
    }
    const badReply = parseGeminiPilotResponse(payload, { status: 'completed', model: payload.model, usage: { total_output_tokens: 907 } });
    expect(badReply.costStatus).toBe('upper-bound');
    const res0534 = await failClosedLedger.generate(id(534), quote, payload, async () => badReply);
    expect(res0534).toMatchObject({ micros: quote, status: 'upper-bound' });
    expect(await failClosedLedger.generate(id(291), quote, payload, async () => badReply)).toBeNull();
  } finally {
    await failClosedLedger.close();
  }

  const zeroActualPath = join(scratch, 'zero-actual-failclosed.jsonl');
  const zeroLedger = await openCleanPlateLedger(zeroActualPath, 200_000);
  try {
    const res = await zeroLedger.generate(id(1), quote, payload, async () => ({
      ok: false, chargedMicros: 0, costStatus: 'actual', errorReason: 'gemini-missing-image',
    }));
    expect(res).toMatchObject({ micros: quote, status: 'upper-bound' });
  } finally {
    await zeroLedger.close();
  }
});

it('refuses a 1.25x-zoomed clean-plate candidate with a typed error while accepting identity, a 1 px shift, and saved receipt bounds', () => {
  const width = 420, height = 340;
  const source: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const permission = new Uint8Array(width * height);
  // Crisp high-contrast 2D cabinet grid + rivets outside the central edit box so registration anchors are unambiguous.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const vBar = Math.abs((x % 48) - 24) <= 2;
      const hBar = Math.abs((y % 44) - 22) <= 2;
      const checker = (((x >> 4) + (y >> 4)) & 1) === 0 ? 18 : -18;
      const tone = vBar || hBar ? 44 : 156 + checker;
      const inMark = x >= 170 && x < 250 && y >= 140 && y < 200;
      permission[p] = inMark ? 255 : 0;
      source.data.set(inMark ? [...ink.rgb, 255] : [tone, tone - 4, tone + 6, 255], p * 4);
    }
  }
  const plan = prepareCleanPlate(source, permission)!;
  const cw = plan.payload.carrierWidth, ch = plan.payload.carrierHeight;
  const baseCarrier = PNG.sync.read(Buffer.from(plan.payload.sourcePngBase64, 'base64')).data;

  const transformCarrier = (zoom: number, shiftX: number, shiftY: number): Raster => {
    const out = new Uint8Array(cw * ch * 4);
    const cx = (cw - 1) / 2, cy = (ch - 1) / 2;
    for (let y = 0; y < ch; y += 1) {
      const sy = Math.max(0, Math.min(ch - 1, Math.round(cy + (y - cy) / zoom - shiftY)));
      for (let x = 0; x < cw; x += 1) {
        const sx = Math.max(0, Math.min(cw - 1, Math.round(cx + (x - cx) / zoom - shiftX)));
        const src = (sy * cw + sx) * 4;
        const dst = (y * cw + x) * 4;
        out[dst] = baseCarrier[src]!;
        out[dst + 1] = baseCarrier[src + 1]!;
        out[dst + 2] = baseCarrier[src + 2]!;
        out[dst + 3] = 255;
      }
    }
    return { width: cw, height: ch, data: out };
  };

  // Identity candidate passes with near-zero registration loss.
  const identity = registerCleanPlate(source, plan, transformCarrier(1, 0, 0));
  expect(identity.registration.lossAfter).toBeLessThan(CLEAN_PLATE_MAX_REGISTRATION_LOSS);

  // 1 px shifted candidate is accepted (re-registered cleanly within threshold).
  const shifted = registerCleanPlate(source, plan, transformCarrier(1, 1, 0));
  expect(shifted.registration.lossAfter).toBeLessThan(CLEAN_PLATE_MAX_REGISTRATION_LOSS);

  // 1.25x-zoomed candidate exceeds registration bounds and throws CleanPlateMisalignedError.
  let caught: unknown = null;
  try {
    registerCleanPlate(source, plan, transformCarrier(1.25, 0, 0));
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(CleanPlateMisalignedError);
  expect(caught).toMatchObject({
    name: 'CleanPlateMisalignedError',
    code: 'clean-plate-misaligned',
    threshold: CLEAN_PLATE_MAX_REGISTRATION_LOSS,
  });
  expect((caught as CleanPlateMisalignedError).lossBefore).toBeGreaterThan(CLEAN_PLATE_MAX_REGISTRATION_LOSS);
  expect((caught as CleanPlateMisalignedError).lossAfter).toBeGreaterThanOrEqual(CLEAN_PLATE_MAX_REGISTRATION_LOSS);

  // Saved receipt calibration: 0083 probe (4.38), 0486 verify (4.76), 0486 probe (6.20),
  // 0180 verify (7.58), and 0131 verify (8.91) stay below threshold; 0083 verify (23.74) is above it.
  for (const passLoss of [4.38, 4.76, 6.20, 7.58, 8.91]) {
    expect(passLoss).toBeLessThan(CLEAN_PLATE_MAX_REGISTRATION_LOSS);
  }
  expect(23.74).toBeGreaterThan(CLEAN_PLATE_MAX_REGISTRATION_LOSS);
});

describe('generatedCleanPlate.compose', () => {
// Synthetic panel with a planted glyph and a protected label; the "provider" carrier is the clean panel with a
// global tone shift larger than the ring drift envelope (the ig-red failure: a whole-panel shift on the plate).
const width = 400, height = 340;
const ink = [215, 30, 80] as const;
function scene(fringe = 0) {
  const source: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const truth: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const permission = new Uint8Array(width * height), protectedPixels = permission.slice();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    const label = x >= 170 && x < 180 && y >= 150 && y < 165;
    const glyph = x >= 130 && x < 230 && y >= 110 && y < 200 && (x < 170 || (y >= 135 && y < 180));
    const level = 120 + Math.round(6 * Math.sin(y / 7) + 5 * Math.sin(x / 9));
    truth.data.set(label ? [37, 37, 37, 255] : [level, level + 3, level - 4, 255], 4 * p);
    source.data.set(glyph && !label ? [...ink, 255] : truth.data.subarray(4 * p, 4 * p + 4), 4 * p);
    permission[p] = glyph ? 255 : 0;
    protectedPixels[p] = label ? 255 : 0;
  }
  // Optional faint ink fringe one pixel outside the mask (antialiased artwork the permission did not cover). It is
  // part of the photograph outside the edit, so the truth keeps it too.
  if (fringe > 0) for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const p = y * width + x;
    if (permission[p] || protectedPixels[p]) continue;
    if (![p - 1, p + 1, p - width, p + width].some(q => permission[q])) continue;
    for (let c = 0; c < 3; c++) {
      const value = Math.round(truth.data[4 * p + c]! * (1 - fringe) + ink[c]! * fringe);
      truth.data[4 * p + c] = value;
      source.data[4 * p + c] = value;
    }
  }
  return { source, truth, permission, protectedPixels };
}

/** The clean panel as a provider carrier, with `shift` added inside the edit guide only (the plate came back off tone). */
function shiftedReturn(truth: Raster, plan: NonNullable<ReturnType<typeof prepareCleanPlate>>, shift: number, shiftScope: 'guide' | 'carrier' = 'guide'): Raster {
  const clean = prepareCleanPlate(truth, plan.mask.map(v => v), {})!;
  const mapping = createGeminiFrameMapping(clean.reference.width, clean.reference.height, plan.payload.carrierWidth, plan.payload.carrierHeight)!;
  const carrier = prepareGeminiFullFrame(clean.reference.data, mapping);
  const guide = prepareGeminiFullFrame(plan.guide, mapping);
  return { width: plan.payload.carrierWidth, height: plan.payload.carrierHeight,
    data: carrier.map((value, i) => i % 4 === 3 || (shiftScope === 'guide' && !guide[i - (i % 4) + 3]) ? value : Math.max(0, Math.min(255, value + shift))) };
}

/** Mean |plate - truth| on the inner seam band (<= 3 px inside the mask), including the protected label's surround. */
function seamError(draft: Raster, truth: Raster, mask: Uint8Array): { error: number; samples: number } {
  let error = 0, samples = 0;
  for (let y = 4; y < height - 4; y++) for (let x = 4; x < width - 4; x++) {
    const p = y * width + x;
    if (!mask[p]) continue;
    let near = false;
    for (let d = -3; d <= 3 && !near; d++) for (let e = -3; e <= 3 && !near; e++) near = !mask[(y + d) * width + x + e];
    if (!near) continue;
    error += Math.abs(draft.data[4 * p]! - truth.data[4 * p]!);
    samples++;
  }
  return { error: error / samples, samples };
}

it('an off-tone plate is matched to the surrounding panel before the locked paste', () => {
  const { source, truth, permission, protectedPixels } = scene();
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  // The whole returned carrier is off tone (the ig-red failure). A shift confined to the edit guide sits inside the
  // dilated write zone, where no seam the blend can see exists; no code ever matched that case.
  const registered = registerCleanPlate(source, plan, shiftedReturn(truth, plan, 6, 'carrier'));
  expect(catalogueWriteScope({ source, draft: registered.draft, permission, protectedPixels })).toEqual({ outsideWrites: 0, alphaChanges: 0 });
  for (let y = 150; y < 165; y++) for (let x = 170; x < 180; x++) {
    const p = (y * width + x) * 4;
    expect([...registered.draft.data.subarray(p, p + 4)]).toEqual([...source.data.subarray(p, p + 4)]);
  }
  const seam = seamError(registered.draft, truth, plan.mask);
  console.info(`clean-plate off-tone seam error=${seam.error.toFixed(2)} samples=${seam.samples}`);
  expect(seam.samples).toBeGreaterThan(200);
  expect(seam.error).toBeLessThan(4);
  expect(registered.compose.outsideWrites).toBe(0);
  // A whole-panel shift is corrected by the ring drift fit or, where that is refused, by the seam blend.
  expect(registered.drift.appliedToPlate || registered.compose.seamBlendDrivenSamples > 0).toBe(true);
  expect(registered.compose.hallucinationFlagged).toBe(0);
}, 20_000);

it('an unshifted clean return keeps its interior (no blend is driven) and writes only inside the mask', () => {
  const { source, truth, permission, protectedPixels } = scene();
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  const registered = registerCleanPlate(source, plan, shiftedReturn(truth, plan, 0));
  expect(catalogueWriteScope({ source, draft: registered.draft, permission, protectedPixels })).toEqual({ outsideWrites: 0, alphaChanges: 0 });
  let error = 0, samples = 0;
  for (let i = 0; i < plan.mask.length; i++) if (plan.mask[i]) { error += Math.abs(registered.draft.data[4 * i]! - truth.data[4 * i]!); samples++; }
  expect(error / samples).toBeLessThan(2);
}, 20_000);

it('never pastes RGB where the provider return is not opaque', () => {
  const { source, truth, permission, protectedPixels } = scene();
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  const clean = shiftedReturn(truth, plan, 0);
  const transparent = { ...clean, data: clean.data.map((value, i) => i % 4 === 3 ? 0 : value) };
  expect(Buffer.from(registerCleanPlate(source, plan, transparent).draft.data).equals(Buffer.from(source.data))).toBe(true);
  // Top half of the carrier partly transparent: no native mask pixel in the top of the ROI is written.
  const partial = { ...clean, data: clean.data.map((value, i) => i % 4 === 3 && i < clean.data.length / 2 ? 128 : value) };
  const draft = registerCleanPlate(source, plan, partial).draft;
  let topWrites = 0, bottomWrites = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    const changed = draft.data[p] !== source.data[p] || draft.data[p + 1] !== source.data[p + 1] || draft.data[p + 2] !== source.data[p + 2];
    if (y < plan.roi.y + plan.roi.height * 0.4) topWrites += Number(changed);
    if (y > plan.roi.y + plan.roi.height * 0.6) bottomWrites += Number(changed);
  }
  expect(topWrites).toBe(0);
  expect(bottomWrites).toBeGreaterThan(0);
}, 30_000);

it('an ink fringe just outside the mask does not pull a correct plate toward it', () => {
  const { source, truth, permission, protectedPixels } = scene(0.12);
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  const registered = registerCleanPlate(source, plan, shiftedReturn(truth, plan, 0));
  const seam = seamError(registered.draft, truth, plan.mask);
  console.info(`clean-plate fringe seam error=${seam.error.toFixed(2)} blend=${registered.compose.seamBlendApplied}`);
  expect(seam.error).toBeLessThan(1.5);
}, 20_000);

it('carries the composition evidence in the forwarded drift record and refuses hallucinated plates', () => {
  const { source, truth, permission, protectedPixels } = scene();
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  const registered = registerCleanPlate(source, plan, shiftedReturn(truth, plan, 0));
  expect(registered.drift.compose).toMatchObject({ outsideWrites: 0, hallucinationFlagged: 0 });
  // Isolated high-contrast specks inside the plate are detail the source never had. They must survive the carrier ->
  // reference resample as an island of at least MIN_ISLAND_PIXELS edge pixels; 3x3 carrier specks never did.
  const SPECK = 6;
  const clean = shiftedReturn(truth, plan, 0);
  const guide = prepareGeminiFullFrame(plan.guide, createGeminiFrameMapping(plan.reference.width, plan.reference.height, clean.width, clean.height)!);
  const specked = { ...clean, data: clean.data.slice() };
  for (let y = 0; y < clean.height; y += 14) for (let x = 0; x < clean.width; x += 14) {
    const o = (y * clean.width + x) * 4;
    if (!guide[o + 3]) continue;
    for (let d = 0; d < SPECK; d++) for (let e = 0; e < SPECK; e++) specked.data.set([0, 0, 0], o + (d * clean.width + e) * 4);
  }
  expect(() => registerCleanPlate(source, plan, specked)).toThrow(CleanPlateHallucinationError);
}, 30_000);
});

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
  const decode = (base64: string) => PNG.sync.read(Buffer.from(base64, 'base64'));
  const mark = { x: 380, y: 300, width: 140, height: 44 };

  describe('clean plate on the Nano Banana 3 hard mask', () => {
    it('sends one native crop of at least 512 px with a tagged mask, no output cap, no aspect ratio and no reference', () => {
      const { source, permission } = photo(900, 700, mark);
      const plan = prepareCleanPlate(source, permission)!;
      const envelope = prepareCleanPlate(source, permission, { route: 'envelope' })!;
      expect(plan).toMatchObject({ route: 'hard-mask', payload: { model: CLEAN_PLATE_HARD_MASK_MODEL, hardMask: true, imageSize: '1K' } });
      expect(plan.payload.samePhotoReference).toBeUndefined();
      expect(plan.envelopeReason).toBeUndefined();
      const { roi } = plan;
      expect(Math.min(roi.width, roi.height)).toBeGreaterThanOrEqual(512);
      expect(roi.width * roi.height).toBeLessThanOrEqual(1024 * 1024);
      expect(roi.width * roi.height).toBeLessThan(source.width * source.height);
      // The crop holds the envelope's own crop: the mark with its margin.
      expect(roi.x).toBeLessThanOrEqual(envelope.roi.x);
      expect(roi.y).toBeLessThanOrEqual(envelope.roi.y);
      expect(roi.x + roi.width).toBeGreaterThanOrEqual(envelope.roi.x + envelope.roi.width);
      expect(roi.y + roi.height).toBeGreaterThanOrEqual(envelope.roi.y + envelope.roi.height);
      // What leaves the device: exactly that crop's pixels and a black and white mask on the same grid.
      const base = decode(plan.payload.sourcePngBase64), sentMask = decode(plan.payload.maskPngBase64);
      expect([base.width, base.height, sentMask.width, sentMask.height]).toEqual([roi.width, roi.height, roi.width, roi.height]);
      for (const [x, y] of [[0, 0], [roi.width - 1, roi.height - 1], [200, 310], [17, 400]] as const) {
        const sent = (y * roi.width + x) * 4, at = ((y + roi.y) * source.width + x + roi.x) * 4;
        expect([...base.data.subarray(sent, sent + 4)]).toEqual([...source.data.subarray(at, at + 4)]);
      }
      const white = (x: number, y: number) => sentMask.data[((y - roi.y) * roi.width + x - roi.x) * 4];
      expect(white(mark.x + 10, mark.y + 10)).toBe(255);
      expect(white(mark.x - 8, mark.y - 8)).toBe(255); // the boundary margin
      expect(white(mark.x - 60, mark.y - 60)).toBe(0);
      expect(sentMask.data.every((value, i) => i % 4 === 3 ? value === 255 : value === 0 || value === 255)).toBe(true);

      const body = JSON.parse(buildGeminiInteractionsRequestBody(plan.payload)) as {
        model: string; input: { type: string; mime_type?: string; annotations?: { reference_type: string }[] }[];
        generation_config: Record<string, unknown>; response_format: Record<string, unknown> };
      expect(body.model).toBe('gemini-nano-banana-3');
      expect(body.generation_config).toEqual({ thinking_level: 'minimal', tool_choice: 'none' });
      expect(body.response_format).toEqual({ type: 'image', mime_type: 'image/png', image_size: '1K', background: 'opaque' });
      const images = body.input.filter(part => part.type === 'image');
      expect(images.map(part => part.annotations?.[0]?.reference_type)).toEqual(['base_image', 'mask']);
      expect(images.every(part => part.mime_type === 'image/png')).toBe(true);
      const batch = buildBatchGenerateContentRequest(plan.payload);
      expect(batch.contents[0]!.parts.flatMap(part => 'inlineData' in part ? [part.imageMetadata?.referenceType] : [])).toEqual(['BASE_IMAGE', 'MASK']);
      expect(batch.generationConfig).toEqual({ responseModalities: ['IMAGE'], imageConfig: { imageSize: '1K', background: 'OPAQUE' },
        thinkingConfig: { thinkingLevel: 'minimal' } });
    });

    it('holds the Nano Banana 3 regional bound for the crop it sends, inside the $0.15 regional hold', () => {
      for (const [width, height, box] of [[900, 700, mark], [1600, 1400, { x: 300, y: 300, width: 600, height: 560 }]] as const) {
        const { source, permission } = photo(width, height, box);
        const plan = prepareCleanPlate(source, permission)!;
        expect(plan.route).toBe('hard-mask');
        const { carrierWidth, carrierHeight, prompt } = plan.payload;
        expect(plan.quote).toBe(geminiRegionalLowCostBound('gemini-nano-banana-3', carrierWidth, carrierHeight,
          geminiRegionalPromptBytes(carrierWidth, carrierHeight, prompt, []), 'minimal', 0));
        expect(plan.quote).toBeGreaterThan(33_600);
        expect(plan.quote).toBeLessThanOrEqual(150_000);
      }
    });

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

    it('writes a native reply only inside the mark and refuses a reply that is not the crop it asked for', () => {
      const { source, clean, permission } = photo(900, 700, mark);
      const plan = prepareCleanPlate(source, permission)!;
      const { roi } = plan;
      const reply: Raster = { width: roi.width, height: roi.height, data: new Uint8Array(roi.width * roi.height * 4) };
      // The provider returns the clean crop, slightly brighter everywhere: only the mark may take its pixels.
      for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
        const at = ((y + roi.y) * source.width + x + roi.x) * 4, to = (y * roi.width + x) * 4;
        reply.data.set([clean.data[at]! + 1, clean.data[at + 1]! + 1, clean.data[at + 2]! + 1, 255], to);
      }
      const { draft } = registerCleanPlate(source, plan, reply);
      expect(outsideWrites(source, draft, permission)).toBe(0);
      const inside = ((mark.y + 20) * source.width + mark.x + 60) * 4;
      expect(Math.abs(draft.data[inside]! - clean.data[inside]!)).toBeLessThanOrEqual(6);
      expect(Math.abs(draft.data[inside + 1]! - clean.data[inside + 1]!)).toBeLessThanOrEqual(6);
      const resized: Raster = { width: roi.width + 64, height: roi.height, data: new Uint8Array((roi.width + 64) * roi.height * 4).fill(255) };
      expect(() => registerCleanPlate(source, plan, resized)).toThrow('incompatible clean-plate geometry');
    });
  });
});

describe('generatedCleanPlateSpend', () => {
  const id = 'v2-catalogue-mask-0534';
  const quote = 136_779;
  const payload: SingleCallPayload = { provider: 'gemini', model: 'offline', prompt: 'remove mark', sourcePngBase64: '',
    maskPngBase64: '', carrierWidth: 1024, carrierHeight: 1024, ratio: '1:1', imageSize: '1K', quality: 'low' };
  const empty: SingleCallReply = { ok: false, errorClass: 'invalid-envelope', costStatus: 'actual', chargedMicros: 32_547 };
  const success: SingleCallReply = { ok: true, costStatus: 'actual', chargedMicros: 51_357 };
  const dirs: string[] = [];
  afterEach(async () => { for (const path of dirs.splice(0)) await rm(path, { recursive: true, force: true }); });
  async function path() {
    await mkdir('.tmp', { recursive: true });
    const dir = await mkdtemp(join(process.cwd(), '.tmp', 'empty-ledger-')); dirs.push(dir);
    return join(dir, 'spend.jsonl');
  }

  it.each([200_000, 169_326])('admits exactly one verified retry within cap %i and replays both receipts', async cap => {
    const file = await path(); const ledger = await openCleanPlateLedger(file, cap);
    const send = vi.fn().mockResolvedValueOnce(empty).mockResolvedValueOnce(success);
    try {
      await ledger.generate(id, quote, payload, send);
      expect(await ledger.generate(id, quote, payload, send, { attempt: 2 })).not.toBeNull();
      expect(await ledger.generate(id, quote, payload, send, { attempt: 2 })).toBeNull();
      expect(await ledger.generate(id, quote, payload, send)).toBeNull();
      expect(send).toHaveBeenCalledTimes(2);
      expect(ledger.snapshot()).toEqual({ capMicros: cap, settledMicros: 83_904, openReservedMicros: 0, attempted: 2, stopped: false });
    } finally { await ledger.close(); }
    const entries = (await readFile(file, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(entries.map(e => [e.event, e.attempt])).toEqual([['reserved', undefined], ['settled', undefined], ['reserved', 2], ['settled', 2]]);
    const replay = await openCleanPlateLedger(file, cap);
    expect(replay.snapshot().settledMicros).toBe(83_904); await replay.close();
  });

  it.each([
    ['upper-bound', { ...empty, costStatus: 'upper-bound' }],
    ['no charge', { ...empty, costStatus: 'no-charge-reported', chargedMicros: 0 }],
    ['zero actual', { ...empty, chargedMicros: 0 }],
    ['non-empty actual', success], ['safety', { ...empty, finishReason: 'IMAGE_SAFETY' }],
    ['fatal', { ...empty, fatalBillingOrAuth: true }], ['overage', { ...empty, chargedMicros: quote + 1 }],
  ] satisfies [string, SingleCallReply][])('denies retry after %s', async (_name, reply) => {
    const ledger = await openCleanPlateLedger(await path(), 500_000); const send = vi.fn(async () => reply);
    try {
      await ledger.generate(id, quote, payload, send);
      expect(await ledger.generate(id, quote, payload, send, { attempt: 2 })).toBeNull();
      expect(send).toHaveBeenCalledOnce();
    } finally { await ledger.close(); }
  });

  it('denies a retry one micro below the full reservation boundary', async () => {
    const ledger = await openCleanPlateLedger(await path(), 169_325); const send = vi.fn(async () => empty);
    try {
      await ledger.generate(id, quote, payload, send);
      expect(await ledger.generate(id, quote, payload, send, { attempt: 2 })).toBeNull();
      expect(send).toHaveBeenCalledOnce();
    } finally { await ledger.close(); }
  });

  it.each(['double', 'upper-bound', 'zero', 'non-empty', 'absent', 'attempt-3', 'mismatch', 'cap'])('rejects forged replay sequence: %s', async kind => {
    const file = await path(); const cap = kind === 'cap' ? 169_325 : 500_000;
    const base = { id, spendCapMicros: cap, timestamp: 'offline' };
    const reserve = { ...base, event: 'reserved', micros: quote };
    const settle = { ...base, event: 'settled', micros: kind === 'zero' ? 0 : 32_547,
      status: kind === 'upper-bound' ? 'upper-bound' : 'actual',
      ...(kind === 'non-empty' ? {} : { verifiedEmptyReply: true }) };
    const retry = { ...reserve, attempt: kind === 'attempt-3' ? 3 : 2 };
    const entries: Record<string, unknown>[] = kind === 'absent' ? [retry] : [reserve, settle, retry];
    if (kind === 'double') entries.push({ ...settle, attempt: 2 }, retry);
    if (kind === 'mismatch') entries.push({ ...settle, attempt: 1 });
    await writeFile(file, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
    await expect(openCleanPlateLedger(file, cap)).rejects.toThrow(/Invalid clean-plate/);
  });

  it('replays old ledgers without granting a new retry', async () => {
    const file = await path();
    const rows = [{ event: 'reserved', micros: quote }, { event: 'settled', micros: 32_547, status: 'actual' }];
    await writeFile(file, rows.map(e => JSON.stringify({ ...e, id, spendCapMicros: 500_000, timestamp: 'old' })).join('\n') + '\n');
    const ledger = await openCleanPlateLedger(file, 500_000);
    try {
      expect(ledger.snapshot()).toMatchObject({ attempted: 1, settledMicros: 32_547, stopped: false });
      expect(await ledger.generate(id, quote, payload, vi.fn(), { attempt: 2 })).toBeNull();
    } finally { await ledger.close(); }
  });
});
