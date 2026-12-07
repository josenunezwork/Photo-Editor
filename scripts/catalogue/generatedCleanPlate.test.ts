import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { PAID_PATCH_PROMPT_LIMIT } from '@/lib/automation/generalImage/paidPatchPrompt';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { buildAiKeysCommand, buildGeminiInteractionsRequestBody, parseGeminiPilotResponse } from '../engine-eval/imggenCoreFlowPilot';
import { encodePngBytes } from '../engine-eval/imageIo';
import { decodePilotCandidateImage } from '../engine-eval/imggenPilotRegistration';
import { maskCrop, outsideWrites } from '../engine-eval/removalMaskAtlas';
import { CLEAN_PLATE_MAX_REGISTRATION_LOSS, CleanPlateMisalignedError, finishCleanPlate, opaqueCleanPlatePermission, prepareCleanPlate, registerCleanPlate, selectCleanPlateSamePhotoReference } from './generatedCleanPlate';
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
  expect(plan.payload.prompt).toContain('shadow-free untinted factory finish, recessed moulding');
  expect(plan.payload.prompt).toContain('crisp original black lettering on clean white labels');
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
