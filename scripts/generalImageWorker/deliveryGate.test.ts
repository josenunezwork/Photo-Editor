import { planGeneralImageFrame, renderGeneralImageFrame, warpGeneralImageFrameMask } from '@/lib/automation/generalImage/framingRaster';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageDeliveryGateEvaluateResult } from '@/lib/automation/generalImage/deliveryGateProtocol';
import {
  GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version,
  GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as version2,
  GENERAL_IMAGE_DELIVERY_GATE_DEFAULT_PRODUCT_PROMPTS as defaults,
  type GeneralImageDeliveryGatePrepareResult,
  type GeneralImageDeliveryGateEvaluateResult,
  GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS,
} from '@/lib/automation/generalImage/deliveryGateTypes';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256, type Sam31Request, type Sam31Response, type Sam31Mask, type Sam31TextRequest } from '@/lib/segmentation/sam31Protocol';
import { DeliveryGateUnavailableError, GeneralImageDeliveryGateCache, deliveryGateStatus } from './deliveryGate';
import {
  buildGeneralImagePixelLockSummary,
  compositeWithInwardMaskLock,
  verifyCandidatePixelLock,
} from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { filterRepeatedPaneBank, type SamBankAcceptedBox } from './samBankRegularity';

const width = 64, height = 64, signal = new AbortController().signal;
const square = (size = 24, x = 16, y = 16) => {
  const out = new Uint8Array(width * height);
  for (let row = y; row < y + size; row++) out.fill(255, row * width + x, row * width + x + size);
  return out;
};
const mask = (bytes = square(), score = 0.9): Sam31Mask => ({ alpha8Base64: Buffer.from(bytes).toString('base64'), score, scoreKind: 'detector-confidence' });
const pixels = (color = [200, 40, 30], support: Uint8Array | null = null) => {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) bytes.set([...(!support || support[i] ? color : [200, 40, 30]), 255], i * 4);
  return encodeGeneralImagePixels(width, height, bytes)!;
};
const source = pixels();
const request = (overrides = {}) => ({ version, taskId: 'task', source, productPrompts: [] as string[], ...overrides });
function response(input: Sam31Request, masks: readonly Sam31Mask[]): Sam31Response {
  return { version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width: input.source.width, height: input.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: input.mode, masks, detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 1, decode: 1 } };
}
function fixture(getMasks: (text: string) => readonly Sam31Mask[] = text => text === 'mailbox' ? [mask()] : [], maxCacheBytes?: number) {
  const segment = vi.fn(async (input: Sam31Request) => response(input, getMasks(input.mode === 'text' ? input.text : '')));
  const cache = new GeneralImageDeliveryGateCache({ segmenter: { segment }, ...(maxCacheBytes === undefined ? {} : { maxCacheBytes }) });
  const evaluate = (prepared: GeneralImageDeliveryGatePrepareResult, candidate = pixels([20, 180, 40], square()), targetAlpha8Base64: string | null = null) => cache.evaluate({ version, taskId: 'task', sourceSha256: prepared.sourceSha256, promptsSha256: prepared.promptsSha256, candidate, targetAlpha8Base64 });
  return { cache, segment, evaluate };
}
const measured = (value: GeneralImageDeliveryGateEvaluateResult | 'unprepared') => { expect(value).not.toBe('unprepared'); if (value === 'unprepared') throw Error('unprepared'); return value; };

describe('worker delivery identity gate', () => {
  it.each(['person', 'human face', 'human hand'])('batches scene prompts and vetoes changes to a detected %s', async protectedPrompt => {
    const segment = vi.fn();
    const segmentTextBatch = vi.fn(async (inputs: readonly Sam31TextRequest[]) => inputs.map(input =>
      response(input, input.text === protectedPrompt || (input.text === 'person' && protectedPrompt !== 'person') ? [mask()] : [])));
    const cache = new GeneralImageDeliveryGateCache({ segmenter: { segment, segmentTextBatch } });
    const prepared = await cache.prepare(request({ layerProgram: true, productPrompts: ['bicycle', 'person', 'Text'] }), signal);
    expect(segment).not.toHaveBeenCalled();
    expect(segmentTextBatch).toHaveBeenCalledOnce();
    expect(segmentTextBatch.mock.calls[0]![0].map(input => input.text)).toEqual(['bicycle', 'text', 'person', 'human face', 'human hand']);
    const evaluate = (candidate: typeof source) => measured(cache.evaluate({
      version, taskId: 'task', sourceSha256: prepared.sourceSha256, promptsSha256: prepared.promptsSha256,
      candidate, targetAlpha8Base64: Buffer.from(square()).toString('base64'),
    }));
    expect(evaluate(pixels([20, 180, 40], square()))).toMatchObject({ pass: false, failures: ['person-identity'] });
    expect(evaluate(pixels([20, 180, 40], square(8, 0, 0)))).toMatchObject({ pass: true, failures: [] });
  });

  it('reports ready only while a segmenter exists and has not been stopped', () => {
    const segment = vi.fn();
    expect(deliveryGateStatus({ segment })).toMatchObject({ ready: true, segmentation: SAM31_MODEL_ID });
    expect(deliveryGateStatus({ segment, failed: false })).toMatchObject({ ready: true });
    expect(deliveryGateStatus({ segment, failed: true })).toMatchObject({ ready: false, segmentation: null });
    expect(deliveryGateStatus(undefined)).toMatchObject({ ready: false, segmentation: null });
  });
  it('admits score and area bounds, binarizes at 127, and retains the smaller duplicate per kind', async () => {
    const lowBytes = new Uint8Array(width * height).fill(127); lowBytes.set(square().map(v => v ? 128 : 127));
    const f = fixture(text => text === 'mailbox' ? [mask(square(25)), mask(lowBytes), mask(square(), 0.79), mask(square(1))] : text === 'locker' ? [mask(new Uint8Array(width * height).fill(255))] : text === 'person' ? [mask(square())] : []);
    const p = await f.cache.prepare(request(), signal);
    expect(p.instances).toEqual([{ id: 'product-0', kind: 'product', areaFraction: 576 / 4096, score: 0.9 }, { id: 'person-0', kind: 'person', areaFraction: 576 / 4096, score: 0.9 }]);
  });
  it('reads every one of twelve text masks and refuses a thirteenth', async () => {
    // Twelve separate 8 x 8 products: under the old four-mask read, the answer itself was refused.
    const twelve = Array.from({ length: 12 }, (_, index) => mask(square(8, (index % 4) * 16, Math.floor(index / 4) * 16)));
    const p = await fixture(text => text === 'mailbox' ? twelve : []).cache.prepare(request(), signal);
    expect(p.instances.filter(instance => instance.kind === 'product')).toHaveLength(12);
    await expect(fixture(text => text === 'mailbox' ? [...twelve, mask(square(8, 48, 48))] : []).cache.prepare(request(), signal)).rejects.toBeInstanceOf(DeliveryGateUnavailableError);
  });
  it('measures product hue without hard-vetoing intentional edits and passes changes outside every mask', async () => {
    const f = fixture(), p = await f.cache.prepare(request(), signal);
    const productChange = measured(f.evaluate(p));
    expect(productChange).toMatchObject({ pass: true, failures: [], measured: ['product-hue'] });
    expect(productChange.products!.dePixelP95).toBeGreaterThan(5);
    expect(measured(f.evaluate(p, pixels([20, 180, 40], square(8, 0, 0))))).toMatchObject({ pass: true, failures: [] });
  });
  it('marks a half-covered instance as target, with alpha greater than zero, and leaves below half as protected telemetry', async () => {
    const f = fixture(), p = await f.cache.prepare(request(), signal), target = square();
    for (let y = 16; y < 40; y++) for (let x = 16; x < 40; x++) target[y * width + x] = x < 28 ? 1 : 0;
    expect(measured(f.evaluate(p, undefined, Buffer.from(target).toString('base64')))).toMatchObject({ pass: true, targetInstanceIds: ['product-0'] });
    target[16 * width + 16] = 0;
    const belowHalf = measured(f.evaluate(p, undefined, Buffer.from(target).toString('base64')));
    expect(belowHalf).toMatchObject({ pass: true, failures: [], targetInstanceIds: [] });
    expect(belowHalf.measured).toContain('product-hue');
  });
  it('fails an obvious changed person and never exempts a person even when covered by target alpha', async () => {
    const f = fixture(text => text === 'person' ? [mask()] : []), p = await f.cache.prepare(request(), signal);
    const v1Fail = measured(f.evaluate(p));
    expect(v1Fail).toMatchObject({ version, pass: false, failures: ['person-identity'] });
    // Strict older v1 readers reject unknown keys, so v1 responses omit failureReasons.
    expect(v1Fail).not.toHaveProperty('failureReasons');
    expect(readExactDataRecord(v1Fail, { required: ['version', 'gateVersion', 'pass', 'failures', 'measured', 'unmeasured', 'targetInstanceIds', 'products', 'people'] })).not.toBeNull();
    const fullTarget = Buffer.from(square()).toString('base64');
    const targetedV2 = measured(f.cache.evaluate({ version: version2, taskId: 'task', sourceSha256: p.sourceSha256, promptsSha256: p.promptsSha256, candidate: pixels([20, 180, 40], square()), targetAlpha8Base64: fullTarget }));
    expect(targetedV2).toMatchObject({ version: version2, pass: false, failures: ['person-identity'], targetInstanceIds: [] });
    expect(targetedV2.failureReasons?.length).toBeGreaterThan(0);
  });
  it('passes unmeasured when no masks are admitted and never returns a collateral key', async () => {
    const f = fixture(() => []), p = await f.cache.prepare(request(), signal), r = measured(f.evaluate(p));
    expect(r).toMatchObject({ pass: true, measured: [] }); expect(r.unmeasured).not.toHaveProperty('collateral-strong');
    expect(parseGeneralImageDeliveryGateEvaluateResult(r)).toEqual(r);
  });
  it('returns unprepared before prepare and after least-recently-used eviction', async () => {
    const f = fixture(undefined, 2 * (source.width * source.height * 5));
    const unknown = { version, sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64), instances: [] };
    expect(f.evaluate(unknown)).toBe('unprepared');
    const a = await f.cache.prepare(request(), signal), b = await f.cache.prepare(request({ source: pixels([100, 20, 40]) }), signal);
    f.evaluate(a, source);
    await f.cache.prepare(request({ source: pixels([60, 20, 40]) }), signal);
    expect(f.evaluate(b)).toBe('unprepared'); expect(f.evaluate(a, source)).not.toBe('unprepared');
  });
  it('retains an oversized entry alone and counts decoded source bytes even without masks', async () => {
    const f = fixture(() => [], 1), a = await f.cache.prepare(request(), signal);
    expect(f.evaluate(a)).not.toBe('unprepared');
    const b = await f.cache.prepare(request({ source: pixels([90, 20, 40]) }), signal);
    expect(f.evaluate(a)).toBe('unprepared'); expect(f.evaluate(b)).not.toBe('unprepared');
  });
  it('unions defaults with extras, always requests person and binds the sorted prompt digest', async () => {
    const f = fixture(), p = await f.cache.prepare(request({ productPrompts: ['hat', 'mailbox'] }), signal);
    const products = [...defaults, 'hat'].sort();
    expect(f.segment.mock.calls.map(([r]) => r.mode === 'text' ? r.text : '')).toEqual([...products, 'person']);
    expect(p.promptsSha256).toBe(createHash('sha256').update(JSON.stringify({ products, people: ['person'] })).digest('hex'));
  });
  it('coalesces same-key prepares and never overlaps SAM calls, even for different keys', async () => {
    const f = fixture(); let active = 0, maximum = 0;
    f.segment.mockImplementation(async input => { active++; maximum = Math.max(maximum, active); await Promise.resolve(); active--; return response(input, []); });
    const a = f.cache.prepare(request(), signal), b = f.cache.prepare(request(), signal);
    expect(a).toBe(b); await Promise.all([a, b]); expect(f.segment).toHaveBeenCalledTimes(9);
    await Promise.all([f.cache.prepare(request({ source: pixels([1, 2, 3]) }), signal), f.cache.prepare(request({ source: pixels([4, 5, 6]) }), signal)]);
    expect(maximum).toBe(1);
  });
  it('retries rejected and aborted preparations instead of caching failure', async () => {
    const f = fixture(); f.segment.mockRejectedValueOnce(new Error('unavailable'));
    await expect(f.cache.prepare(request(), signal)).rejects.toBeInstanceOf(DeliveryGateUnavailableError);
    await f.cache.prepare(request(), signal); expect(f.segment).toHaveBeenCalledTimes(10);
    const abort = new AbortController(), other = request({ source: pixels([1, 2, 3]) });
    f.segment.mockImplementationOnce(async input => { abort.abort(); return response(input, []); });
    await expect(f.cache.prepare(other, abort.signal)).rejects.toBeInstanceOf(DeliveryGateUnavailableError);
    await expect(f.cache.prepare(other, signal)).resolves.toHaveProperty('instances');
  });
  it.each(['sourceSha256', 'width', 'height', 'modelId', 'checkpointSha256', 'requestId', 'version', 'mode'])('refuses a SAM %s identity mismatch', async key => {
    const f = fixture(); f.segment.mockImplementationOnce(async input => ({ ...response(input, []), [key]: key === 'width' || key === 'height' ? 1 : 'substituted' } as Sam31Response));
    await expect(f.cache.prepare(request(), signal)).rejects.toBeInstanceOf(DeliveryGateUnavailableError);
  });
  it('refuses malformed mask bytes and non-finite scores', async () => {
    for (const m of [{ ...mask(), alpha8Base64: 'AA==' }, { ...mask(), score: NaN }]) {
      const f = fixture(() => [m]); await expect(f.cache.prepare(request(), signal)).rejects.toBeInstanceOf(DeliveryGateUnavailableError);
    }
  });
  it('refuses equal-area grid substitution in prepare and evaluate', async () => {
    const f = fixture(), p = await f.cache.prepare(request(), signal), reshaped = { ...source, width: 128, height: 32 };
    await expect(f.cache.prepare(request({ source: reshaped }), signal)).rejects.toBeInstanceOf(DeliveryGateUnavailableError);
    expect(measured(f.evaluate(p, reshaped))).toMatchObject({ pass: false, failures: ['dimensions'] });
  });
  it('admits a small 40 px-tall person below the product minArea fraction and catches local damage on it', async () => {
    const w = 1000, h = 500, total = w * h;
    const srcBytes = new Uint8Array(total * 4);
    const personBytes = new Uint8Array(total);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let r = 170, g = 175, b = 180;
      if (x >= 400 && x < 406 && y >= 200 && y < 240) {
        personBytes[i] = 255; // 240 px (below 5e-4 * 500,000 = 250 px)
        r = 215; g = 170; b = 140;
      }
      srcBytes.set([r, g, b, 255], i * 4);
    }
    const smallSrc = encodeGeneralImagePixels(w, h, srcBytes)!;
    const candBytes = new Uint8Array(srcBytes);
    for (let y = 200; y < 240; y++) for (let x = 400; x < 406; x++) {
      const p = (y * w + x) * 4;
      candBytes[p] = 195; candBytes[p + 1] = 166; candBytes[p + 2] = 156;
    }
    const smallCand = encodeGeneralImagePixels(w, h, candBytes)!;
    const smallMask: Sam31Mask = { alpha8Base64: Buffer.from(personBytes).toString('base64'), score: 0.9, scoreKind: 'detector-confidence' };
    const f = fixture(text => text === 'person' ? [smallMask] : []);
    const prepared = await f.cache.prepare({ version, taskId: 'task', source: smallSrc, productPrompts: [] }, signal);
    expect(prepared.instances).toHaveLength(1);
    expect(prepared.instances[0]!.kind).toBe('person');
    const ev = measured(f.evaluate(prepared, smallCand));
    expect(ev.pass).toBe(false);
    expect(ev.failures).toContain('person-identity');
  });
  it('never exempts a product mask as target when it overlaps a detected person mask', async () => {
    const f = fixture(text => text === 'mailbox' || text === 'person' ? [mask(square())] : []);
    const p = await f.cache.prepare(request(), signal);
    const fullTarget = Buffer.from(square()).toString('base64');
    const ev = measured(f.evaluate(p, pixels([20, 180, 40], square()), fullTarget));
    expect(ev.pass).toBe(false);
    expect(ev.targetInstanceIds).toEqual([]);
  });

  it('admits close-up portrait person masks above the product maxArea limit and catches local person damage even when covered by target alpha', async () => {
    const portraitMask = square(56, 4, 4); // 3136 / 4096 = 76.6% > product maxArea 0.6
    const f = fixture(text => text === 'person' ? [mask(portraitMask)] : []);
    const p = await f.cache.prepare(request(), signal);
    expect(p.instances).toHaveLength(1);
    expect(p.instances[0]!.kind).toBe('person');
    const fullTarget = Buffer.from(portraitMask).toString('base64');
    const ev = measured(f.evaluate(p, pixels([20, 180, 40], portraitMask), fullTarget));
    expect(ev.pass).toBe(false);
    expect(ev.failures).toContain('person-identity');
  });

  it('carries regional-edit plain notes in v2 responses while leaving strict v1 responses untouched', async () => {
    const rw = 240, rh = 200, rn = rw * rh;
    const srcBytes = new Uint8Array(rn * 4);
    const candBytes = new Uint8Array(rn * 4);
    const personBytes = new Uint8Array(rn);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      let r = 160, g = 166, b = 172;
      if (y < 70 && x < 70) { r = 195; g = 88; b = 62; }
      else if (y >= 70 && y < 140 && x < 70) { r = 74; g = 148; b = 82; }
      else if (y < 70 && x >= 110 && x < 145) { r = 68; g = 115; b = 186; }
      else if (y >= 70 && y < 140 && x >= 110 && x < 145) { r = 208; g = 180; b = 76; }
      if (x >= 150 && x < 210 && y >= 24 && y < 180) {
        personBytes[i] = 255;
        r = y < 74 ? 216 : 190;
        g = y < 74 ? 170 : 176;
        b = y < 74 ? 140 : 122;
      }
      srcBytes.set([r, g, b, 255], i * 4);
      if (x >= 80) {
        const lum = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
        candBytes.set([lum, lum, lum, 255], i * 4);
      } else {
        candBytes.set([r, g, b, 255], i * 4);
      }
    }
    const regionalSrc = encodeGeneralImagePixels(rw, rh, srcBytes)!;
    const regionalCand = encodeGeneralImagePixels(rw, rh, candBytes)!;
    const personMask: Sam31Mask = { alpha8Base64: Buffer.from(personBytes).toString('base64'), score: 0.95, scoreKind: 'detector-confidence' };
    const f = fixture(text => text === 'person' ? [personMask] : []);
    const prepared = await f.cache.prepare({ version, taskId: 'task', source: regionalSrc, productPrompts: [] }, signal);

    const v1Res = measured(f.evaluate(prepared, regionalCand));
    expect(v1Res.pass).toBe(true);
    expect(v1Res).not.toHaveProperty('notes');
    expect(readExactDataRecord(v1Res, { required: ['version', 'gateVersion', 'pass', 'failures', 'measured', 'unmeasured', 'targetInstanceIds', 'products', 'people'] })).not.toBeNull();

    const v2Res = measured(f.cache.evaluate({
      version: version2,
      taskId: 'task',
      sourceSha256: prepared.sourceSha256,
      promptsSha256: prepared.promptsSha256,
      candidate: regionalCand,
      targetAlpha8Base64: null,
    }));
    expect(v2Res.pass).toBe(true);
    expect(v2Res.notes).toContain('people in the edited area were changed with it');
  });

  it('protects people the detector finds while leaving a targeted product-only mask unchecked when the detector finds no person', async () => {
    const fullTarget = Buffer.from(square()).toString('base64');
    // Product-only detection (detector misses a person): targeted product is exempted and person-identity is unmeasured.
    const productOnly = fixture(text => text === 'mailbox' ? [mask(square())] : []);
    const pOnly = await productOnly.cache.prepare(request(), signal);
    const rOnly = measured(productOnly.evaluate(pOnly, pixels([20, 180, 40], square()), fullTarget));
    expect(rOnly.pass).toBe(true);
    expect(rOnly.measured).not.toContain('person-identity');
    expect(rOnly.targetInstanceIds).toEqual(['product-0']);

    // Adding an independent person detection over the same pixels catches the change and refuses product exemption.
    const withPerson = fixture(text => text === 'mailbox' || text === 'person' ? [mask(square())] : []);
    const pBoth = await withPerson.cache.prepare(request(), signal);
    const rBoth = measured(withPerson.evaluate(pBoth, pixels([20, 180, 40], square()), fullTarget));
    expect(rBoth.pass).toBe(false);
    expect(rBoth.failures).toContain('person-identity');
    expect(rBoth.measured).toContain('person-identity');
    expect(rBoth.targetInstanceIds).toEqual([]);
  });

  it('measures sub-target product telemetry without vetoing intentional LayerProgram edits', async () => {
    const f = fixture(), p = await f.cache.prepare(request(), signal);
    // Product is 24x24 at (16..39, 16..39) = 576 px; target is an 8x8 patch (~11% < 50%) inside it.
    const subTarget = square(8, 20, 20);
    const subTargetB64 = Buffer.from(subTarget).toString('base64');

    const cleanEdit = measured(f.evaluate(p, pixels([20, 180, 40], subTarget), subTargetB64));
    expect(cleanEdit.pass).toBe(true);
    expect(cleanEdit.failures).toEqual([]);
    expect(cleanEdit.measured).toContain('product-hue');
    expect(cleanEdit.products!.dePixelP95).toBeLessThan(5);

    const drifted = square(8, 20, 20);
    for (let y = 32; y < 39; y++) for (let x = 32; x < 39; x++) drifted[y * width + x] = 255;
    const driftedEdit = measured(f.evaluate(p, pixels([20, 180, 40], drifted), subTargetB64));
    expect(driftedEdit.pass).toBe(true);
    expect(driftedEdit.failures).toEqual([]);
    expect(driftedEdit.products!.dePixelP95).toBeGreaterThan(5);
  });

  it('passes product-hue when editing non-person pixels of a product that overlaps a person, while still failing if the person changes', async () => {
    // Product covers (8..48, 16..48) = 40x32; person overlaps its right 40% at (32..48, 16..48) = 16x32.
    const productMask = new Uint8Array(width * height);
    const personMask = new Uint8Array(width * height);
    const lockerTarget = new Uint8Array(width * height);
    for (let y = 16; y < 48; y++) {
      for (let x = 8; x < 48; x++) productMask[y * width + x] = 255;
      for (let x = 32; x < 48; x++) personMask[y * width + x] = 255;
      // Target covers the left locker portion only, with person subtracted (ADR 0163).
      for (let x = 8; x < 28; x++) lockerTarget[y * width + x] = 255;
    }
    const f = fixture(text => text === 'locker' ? [mask(productMask)] : text === 'person' ? [mask(personMask)] : []);
    const p = await f.cache.prepare(request(), signal);
    const targetB64 = Buffer.from(lockerTarget).toString('base64');

    // Changing only inside lockerTarget leaves the person and untargeted locker untouched -> passes.
    const clean = measured(f.evaluate(p, pixels([20, 180, 40], lockerTarget), targetB64));
    expect(clean.pass).toBe(true);
    expect(clean.failures).toEqual([]);
    expect(clean.targetInstanceIds).toEqual([]);

    // Damaging the person still fails person-identity even with targetB64 set.
    const personDamaged = new Uint8Array(lockerTarget);
    for (let y = 20; y < 44; y++) for (let x = 34; x < 46; x++) personDamaged[y * width + x] = 255;
    const damaged = measured(f.evaluate(p, pixels([20, 180, 40], personDamaged), targetB64));
    expect(damaged.pass).toBe(false);
    expect(damaged.failures).toContain('person-identity');
  });

  it('does not veto product background-isolation edits when no person is affected', async () => {
    const rw = 128, rh = 96, rn = rw * rh;
    const prodMask = new Uint8Array(rn);
    const srcBytes = new Uint8Array(rn * 4);
    const cleanBytes = new Uint8Array(rn * 4);
    const tintedBytes = new Uint8Array(rn * 4);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      const inProd = x >= 20 && x < 108 && y >= 18 && y < 78;
      const inStand = x >= 36 && x < 92 && y >= 64 && y < 78;
      prodMask[i] = inProd ? 255 : 0;
      const seam = inProd && x % 12 === 0;
      if (inProd) {
        srcBytes.set(inStand ? [24, 24, 26, 255] : seam ? [136, 137, 134, 255] : [190, 191, 188, 255], i * 4);
        cleanBytes.set(seam ? [150, 150, 151, 255] : [206, 206, 207, 255], i * 4);
        tintedBytes.set(seam ? [110, 140, 175, 255] : [172, 198, 224, 255], i * 4);
      } else {
        srcBytes.set([110, 96, 84, 255], i * 4);
        cleanBytes.set([255, 255, 255, 255], i * 4);
        tintedBytes.set([255, 255, 255, 255], i * 4);
      }
    }
    const srcImg = encodeGeneralImagePixels(rw, rh, srcBytes)!;
    const cleanImg = encodeGeneralImagePixels(rw, rh, cleanBytes)!;
    const tintedImg = encodeGeneralImagePixels(rw, rh, tintedBytes)!;
    const prodSam: Sam31Mask = { alpha8Base64: Buffer.from(prodMask).toString('base64'), score: 0.92, scoreKind: 'detector-confidence' };
    const f = fixture(text => text === 'locker' ? [prodSam] : []);
    const prepared = await f.cache.prepare({ version, taskId: 'task', source: srcImg, productPrompts: [] }, signal);
    expect(measured(f.evaluate(prepared, cleanImg, null))).toMatchObject({ pass: true, failures: [], measured: expect.arrayContaining(['product-hue']) });
    expect(measured(f.evaluate(prepared, tintedImg, null))).toMatchObject({ pass: true, failures: [], measured: expect.arrayContaining(['product-hue']) });
  });
});

describe('framed identity checks', () => {
  const size = { width: 160, height: 128 };
  const output = { width: 128, height: 100 };
  const product = new Uint8Array(size.width * size.height);
  const person = new Uint8Array(product.length);
  const data = new Uint8Array(product.length * 4);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const i = y * size.width + x;
      product[i] = x >= 24 && x < 91 && y >= 20 && y < 109 ? 255 : 0;
      person[i] = x >= 105 && x < 137 && y >= 35 && y < 94 ? 255 : 0;
      const sign = x > 30 && x < 72 && y > 31 && y < 59;
      const line = (x % 7 <= 1 || y % 13 <= 1);
      const hardware = x >= 46 && x < 70 && y >= 70 && y < 95;
      const face = x >= 113 && x < 130 && y >= 40 && y < 63;
      data.set(product[i] ? sign && line ? [235, 235, 235, 255] : hardware ? [232, 224, 88, 255] : [28, 62, 120, 255]
        : person[i] ? face && line ? [28, 27, 26, 255] : face ? [194, 124, 96, 255] : [26, 30, 44, 255] : [94, 146, 61, 255], i * 4);
    }
  }
  const frame = planGeneralImageFrame(size, output, { kind: 'crop', centerX: 0.5, centerY: 0.5, rotation: 3, zoom: 1 }, null)!;
  const edited = (change?: (x: number, y: number) => readonly number[] | null) => {
    const bytes = data.slice();
    if (change) for (let i = 0; i < product.length; i++) {
      const color = change(i % size.width, Math.floor(i / size.width));
      if (color) bytes.set(color, i * 4);
    }
    return encodeGeneralImagePixels(output.width, output.height, renderGeneralImageFrame({ ...size, data: bytes }, output, frame, null))!;
  };
  async function framingFixture() {
    const { cache } = fixture(text => text === 'mailbox' ? [mask(product)] : text === 'person' ? [mask(person)] : []);
    const prepared = await cache.prepare(request({ source: encodeGeneralImagePixels(size.width, size.height, data)! }), signal);
    const evaluate = (candidate: ReturnType<typeof edited>, alignment: typeof frame | null = frame) => measured(cache.evaluate({
      version: version2, taskId: 'task', sourceSha256: prepared.sourceSha256, promptsSha256: prepared.promptsSha256,
      candidate, targetAlpha8Base64: null, ...(alignment ? { frame: alignment } : {}),
    }));
    return { evaluate };
  }

  it('preserves moved products, lettering, hardware and people after a size change', async () => {
    const { evaluate } = await framingFixture();
    expect(evaluate(edited())).toMatchObject({ pass: true, products: { dePixelP95: 0, edgeF1: 1 }, people: { dePixelP95: 0 } });
  });

  it('flags damaged faces as person-identity under the same transform while keeping product metrics non-vetoing', async () => {
    const { evaluate } = await framingFixture();
    const faceDamage = (x: number, y: number) => x >= 113 && x < 130 && y >= 40 && y < 63 ? [194, 124, 96, 255] : null;
    expect(evaluate(edited(faceDamage))).toMatchObject({ pass: false, failures: ['person-identity'] });
    const hardwareChange = (x: number, y: number) => x >= 46 && x < 70 && y >= 70 && y < 95 ? [28, 62, 120, 255] : null;
    const hardwareRes = evaluate(edited(hardwareChange));
    expect(hardwareRes).toMatchObject({ pass: true, failures: [] });
    expect(hardwareRes.products!.dePixelP95).toBeGreaterThan(5);
  });

  it('refuses a changed grid without a transform and a crop that leaves a person off-canvas', async () => {
    const { evaluate } = await framingFixture();
    expect(evaluate(edited(), null)).toMatchObject({ pass: false, failures: ['dimensions'] });
    const clipped = planGeneralImageFrame(size, output, { kind: 'crop', centerX: 0, centerY: 0.5, zoom: 2, rotation: 0 }, null)!;
    const candidate = encodeGeneralImagePixels(output.width, output.height, renderGeneralImageFrame({ ...size, data }, output, clipped, null))!;
    expect(evaluate(candidate, clipped)).toMatchObject({ pass: false, failures: expect.arrayContaining(['person-identity']) });
  });

  it('checks a moved cutout on white at the requested size', async () => {
    const { cache } = fixture(text => text === 'mailbox' ? [mask(product)] : []);
    const prepared = await cache.prepare(request({ source: encodeGeneralImagePixels(size.width, size.height, data)! }), signal);
    const aligned = planGeneralImageFrame(size, output, { kind: 'product', regionId: 'mailbox', fill: 0.84 }, product)!;
    const moved = renderGeneralImageFrame({ ...size, data }, output, aligned, { size, alpha: product });
    const movedMask = warpGeneralImageFrameMask(product, aligned).mask;
    const occupiedRows = Array.from({ length: output.height }, (_, y) => movedMask.subarray(y * output.width, (y + 1) * output.width).some(Boolean));
    expect(occupiedRows.filter(Boolean)).toHaveLength(84);
    expect(occupiedRows.indexOf(true)).toBe(8);
    expect(moved.slice(0, 4)).toEqual(new Uint8Array([255, 255, 255, 255]));
    expect(measured(cache.evaluate({
      version: version2, taskId: 'task', sourceSha256: prepared.sourceSha256, promptsSha256: prepared.promptsSha256,
      candidate: encodeGeneralImagePixels(output.width, output.height, moved)!, targetAlpha8Base64: null, frame: aligned,
    }))).toMatchObject({ pass: true, failures: [] });
  });
});

describe('deliveryGate.faceHand', () => {
  const width = 64, height = 64, signal = new AbortController().signal;
  const rect = (x: number, y: number, w: number, h = w) => {
    const out = new Uint8Array(width * height);
    for (let row = y; row < y + h; row++) out.fill(255, row * width + x, row * width + x + w);
    return out;
  };
  const sam = (bytes: Uint8Array, score = 0.94): Sam31Mask => ({ alpha8Base64: Buffer.from(bytes).toString('base64'), score, scoreKind: 'detector-confidence' });
  const frame = (support: Uint8Array | null = null) => {
    const bytes = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) bytes.set([...(support && support[i] ? [20, 180, 40] : [200, 40, 30]), 255], i * 4);
    return encodeGeneralImagePixels(width, height, bytes)!;
  };
  const response = (input: Sam31TextRequest, masks: readonly Sam31Mask[]): Sam31Response => ({
    version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width, height, modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: input.mode, masks, detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
  });
  /** SAM answers keyed by the prompt text; a 'face'/'hand' key answers both the bare and the "human ..." prompt. */
  async function run(answers: Record<string, readonly Sam31Mask[]>, edit: Uint8Array) {
    const segmentTextBatch = vi.fn(async (inputs: readonly Sam31TextRequest[]) => inputs.map(input =>
      response(input, answers[input.text.replace(/^human /, '')] ?? [])));
    const cache = new GeneralImageDeliveryGateCache({ segmenter: { segment: vi.fn(), segmentTextBatch } });
    const prepared = await cache.prepare({ version, taskId: 'task', source: frame(), productPrompts: ['cable'], layerProgram: true }, signal);
    const result = cache.evaluate({
      version, taskId: 'task', sourceSha256: prepared.sourceSha256, promptsSha256: prepared.promptsSha256,
      candidate: frame(edit), targetAlpha8Base64: Buffer.from(edit).toString('base64'),
    }) as GeneralImageDeliveryGateEvaluateResult;
    return { prepared, result };
  }
  const dial = rect(44, 44, 12);
  const persons = (prepared: { instances: readonly { kind: string }[] }) => prepared.instances.filter(instance => instance.kind === 'person');

  describe('delivery gate face and hand anchoring', () => {
    it('asks for a human face and a human hand, not a bare face or hand', () => {
      expect([...GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS]).toEqual(['person', 'human face', 'human hand']);
    });
    it('does not hold a watch dial that SAM calls a face when no person is found (negative control)', async () => {
      const { prepared, result } = await run({ face: [sam(dial)] }, dial);
      expect(persons(prepared)).toEqual([]);
      expect(result).toMatchObject({ pass: true, failures: [] });
    });
    it('does not hold a clock hand or badge that SAM calls a hand or face when no person is found (negative control)', async () => {
      const clockHand = rect(40, 10, 4, 14);
      const { prepared, result } = await run({ hand: [sam(clockHand)], face: [sam(rect(10, 44, 10))] }, clockHand);
      expect(persons(prepared)).toEqual([]);
      expect(result).toMatchObject({ pass: true });
    });
    it('drops a face-like dial away from a detected person but keeps the person', async () => {
      const { prepared } = await run({ person: [sam(rect(4, 4, 24, 40))], face: [sam(dial)] }, dial);
      expect(persons(prepared)).toHaveLength(1);
    });
    it('still protects a face on a detected person (positive control)', async () => {
      const face = rect(10, 8, 10);
      const { prepared, result } = await run({ person: [sam(rect(4, 4, 24, 40))], face: [sam(face)] }, face);
      expect(persons(prepared)).toHaveLength(2);
      expect(result).toMatchObject({ pass: false, failures: ['person-identity'] });
    });
    it('still protects a hand on a detected person (positive control)', async () => {
      const hand = rect(8, 30, 8);
      const { prepared, result } = await run({ person: [sam(rect(4, 4, 24, 40))], hand: [sam(hand)] }, hand);
      expect(persons(prepared)).toHaveLength(2);
      expect(result).toMatchObject({ pass: false, failures: ['person-identity'] });
    });
    it('still protects a large close-up face when SAM finds no person (portrait fallback)', async () => {
      const face = rect(12, 8, 40, 48);
      const { result } = await run({ face: [sam(face)] }, face);
      expect(result).toMatchObject({ pass: false, failures: ['person-identity'] });
    });
  });
});

describe('personOverlapLock', () => {
const WIDTH = 1380;
const HEIGHT = 698;

/** Recorded 47 closed locker panes from `warehouse-lockers-composite.webp` (1380 x 698). */
const RECORDED_CLOSED_PANES: readonly Readonly<{ x: number; y: number; width: number; height: number }>[] = [
  { x: 0, y: 142, width: 43, height: 107 }, { x: 0, y: 286, width: 43, height: 108 },
  { x: 0, y: 429, width: 43, height: 112 }, { x: 0, y: 573, width: 43, height: 115 },
  { x: 79, y: 142, width: 48, height: 103 }, { x: 79, y: 281, width: 48, height: 106 },
  { x: 79, y: 420, width: 48, height: 109 }, { x: 79, y: 558, width: 48, height: 113 },
  { x: 161, y: 141, width: 47, height: 101 }, { x: 161, y: 276, width: 47, height: 102 },
  { x: 161, y: 410, width: 47, height: 106 }, { x: 161, y: 545, width: 47, height: 109 },
  { x: 242, y: 141, width: 46, height: 97 }, { x: 242, y: 271, width: 46, height: 99 },
  { x: 242, y: 401, width: 46, height: 103 }, { x: 242, y: 531, width: 46, height: 106 },
  { x: 320, y: 140, width: 44, height: 95 }, { x: 320, y: 266, width: 44, height: 97 },
  { x: 320, y: 392, width: 44, height: 100 }, { x: 320, y: 518, width: 44, height: 103 },
  { x: 395, y: 140, width: 43, height: 91 }, { x: 395, y: 261, width: 43, height: 94 },
  { x: 395, y: 383, width: 43, height: 97 }, { x: 395, y: 505, width: 43, height: 100 },
  // Col 6 (Row 0 open cubby omitted)
  { x: 469, y: 257, width: 41, height: 91 }, { x: 469, y: 375, width: 41, height: 94 },
  { x: 469, y: 493, width: 41, height: 96 },
  { x: 534, y: 132, width: 40, height: 93 }, { x: 537, y: 253, width: 40, height: 88 },
  { x: 537, y: 367, width: 40, height: 91 }, { x: 537, y: 482, width: 40, height: 93 },
  { x: 603, y: 139, width: 40, height: 83 }, { x: 603, y: 249, width: 40, height: 86 },
  { x: 603, y: 360, width: 40, height: 88 }, { x: 603, y: 470, width: 40, height: 91 },
  { x: 668, y: 138, width: 37, height: 82 }, { x: 668, y: 245, width: 37, height: 83 },
  { x: 668, y: 352, width: 37, height: 86 }, { x: 668, y: 460, width: 37, height: 87 },
  { x: 731, y: 138, width: 36, height: 79 }, { x: 731, y: 241, width: 36, height: 81 },
  { x: 731, y: 345, width: 36, height: 83 }, { x: 731, y: 449, width: 36, height: 85 },
  // Col 11 (Rows 1-2 touch the left worker's khaki sleeve)
  { x: 791, y: 138, width: 35, height: 76 }, { x: 791, y: 237, width: 35, height: 79 },
  { x: 791, y: 338, width: 35, height: 81 }, { x: 791, y: 439, width: 35, height: 82 },
];

/** Recorded left worker's sleeve + torso silhouette overlapping Col 11 Rows 1-2 (`x = 793..844, y = 216..388`). */
const WORKER_SLEEVE_RECT = { x: 793, y: 216, width: 120, height: 172 };

function fillAlpha(mask: Uint8Array, rect: Readonly<{ x: number; y: number; width: number; height: number }>): void {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    const row = y * WIDTH;
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      mask[row + x] = 255;
    }
  }
}

describe('person overlap exclusion on recorded locker-bank geometry', () => {
  it('excludes the overlapping worker sleeve from the editable region by construction so every person pixel stays bit-identical', () => {
    const unionAlpha = new Uint8Array(WIDTH * HEIGHT);
    const boxes: SamBankAcceptedBox[] = RECORDED_CLOSED_PANES.map((bbox, index) => {
      fillAlpha(unionAlpha, bbox);
      return { score: 0.905 - index * 0.001, bbox, area: bbox.width * bbox.height };
    });

    const personMask = new Uint8Array(WIDTH * HEIGHT);
    fillAlpha(personMask, WORKER_SLEEVE_RECT);

    // Before person subtraction, Col 11 Rows 1-2 directly overlap the worker's khaki sleeve.
    let rawOverlap = 0;
    for (let i = 0; i < unionAlpha.length; i += 1) {
      if (unionAlpha[i]! > 0 && personMask[i]! > 0) rawOverlap += 1;
    }
    expect(rawOverlap).toBeGreaterThan(2_000);

    // Build source photo with steel doors, dark panes, open doorless cubby at Col 6 Row 0, and light khaki sleeve.
    const sourceRgba = new Uint8Array(WIDTH * HEIGHT * 4);
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        const i = y * WIDTH + x;
        const off = i * 4;
        const inOpenCubby = x >= 453 && x < 518 && y >= 120 && y < 239;
        if (personMask[i]! > 0) {
          sourceRgba[off] = 185; sourceRgba[off + 1] = 178; sourceRgba[off + 2] = 152; sourceRgba[off + 3] = 255;
        } else if (inOpenCubby) {
          sourceRgba[off] = 8; sourceRgba[off + 1] = 7; sourceRgba[off + 2] = 7; sourceRgba[off + 3] = 255;
        } else if (unionAlpha[i]! > 0) {
          sourceRgba[off] = 48; sourceRgba[off + 1] = 52; sourceRgba[off + 2] = 56; sourceRgba[off + 3] = 255;
        } else {
          sourceRgba[off] = 72; sourceRgba[off + 1] = 71; sourceRgba[off + 2] = 68; sourceRgba[off + 3] = 255;
        }
      }
    }

    const filtered = filterRepeatedPaneBank({
      unionAlpha,
      acceptedBoxes: boxes,
      width: WIDTH,
      height: HEIGHT,
      sourceRgba,
      personMasks: [personMask],
      personDilatePx: 2,
    });

    expect(filtered.applied).toBe(true);
    expect(filtered.keptPanes).toHaveLength(47);

    // Zero overlap with the person mask by construction.
    let postOverlap = 0;
    for (let i = 0; i < filtered.alpha.length; i += 1) {
      if (filtered.alpha[i]! > 0 && personMask[i]! > 0) postOverlap += 1;
    }
    expect(postOverlap).toBe(0);

    // Simulate a model candidate that edits every pane AND darkens the worker's sleeve by 29/255.
    const rawCandidate = new Uint8Array(sourceRgba);
    for (let i = 0; i < WIDTH * HEIGHT; i += 1) {
      const off = i * 4;
      if (personMask[i]! > 0) {
        rawCandidate[off] = 185 - 29;
        rawCandidate[off + 1] = 178 - 29;
        rawCandidate[off + 2] = 152 - 29;
      } else if (unionAlpha[i]! > 0) {
        rawCandidate[off] = 88;
        rawCandidate[off + 1] = 94;
        rawCandidate[off + 2] = 102;
      }
    }

    // Without person exclusion, compositing through raw unionAlpha WOULD alter sleeve pixels!
    const withoutPersonExclusion = compositeWithInwardMaskLock(sourceRgba, rawCandidate, unionAlpha, WIDTH, HEIGHT);
    let sleeveChangedWithoutExclusion = 0;
    for (let i = 0; i < personMask.length; i += 1) {
      if (personMask[i]! === 0) continue;
      const off = i * 4;
      if (
        withoutPersonExclusion.pixels[off] !== sourceRgba[off]
        || withoutPersonExclusion.pixels[off + 1] !== sourceRgba[off + 1]
        || withoutPersonExclusion.pixels[off + 2] !== sourceRgba[off + 2]
      ) {
        sleeveChangedWithoutExclusion += 1;
      }
    }
    expect(sleeveChangedWithoutExclusion).toBeGreaterThan(2_000);

    // With person exclusion by construction, every pixel of the person mask is bit-identical (0/255).
    const locked = compositeWithInwardMaskLock(sourceRgba, rawCandidate, filtered.alpha, WIDTH, HEIGHT);
    expect(locked.outsideFeatherMaxDelta).toBe(0);
    expect(() => verifyCandidatePixelLock(sourceRgba, locked.pixels, locked.featherWeights)).not.toThrow();

    let personChanged = 0;
    let personMaxDelta = 0;
    for (let i = 0; i < personMask.length; i += 1) {
      if (personMask[i]! === 0) continue;
      const off = i * 4;
      for (let c = 0; c < 4; c += 1) {
        const d = Math.abs(locked.pixels[off + c]! - sourceRgba[off + c]!);
        if (d > 0) personChanged += 1;
        if (d > personMaxDelta) personMaxDelta = d;
      }
    }
    expect(personChanged).toBe(0);
    expect(personMaxDelta).toBe(0);

    const summary = buildGeneralImagePixelLockSummary(sourceRgba, locked.pixels, filtered.alpha, WIDTH, HEIGHT);
    expect(summary).toMatchObject({
      outsideAreaMaxDelta: 0,
      outsideAreaChangedPixels: 0,
      summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence,
    });
  });
});
});
