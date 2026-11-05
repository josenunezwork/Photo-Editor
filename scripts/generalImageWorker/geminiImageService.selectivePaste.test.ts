import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageInspectionRect, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { capGeminiMeasurements, createExperimentalGeminiFullFrameImageService, createGeminiImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, type GeminiTaskRegions } from './geminiImageService';
import { createGeminiFrameMapping, cropGeminiFocusWindow, planGeminiFocusWindow, prepareGeminiFullFrame } from './geminiFrameMapping';
import { parsePromptTargetBoxes, selectivePasteParameters } from './selectivePaste';

const model = 'gemini-nano-banana-2.1';
const signal = () => new AbortController().signal;
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
const output = (data: Buffer) => new Response(JSON.stringify({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: data.toString('base64') }] }] }), { status: 200 });
const width = 600, height = 600, carrier = 1024;
const rgba = new Uint8Array(width * height * 4);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set([50 + Math.round(x / 8), 70 + Math.round(y / 8), 110, x === 300 ? 0 : y % 50 === 0 ? 180 : 255], (y * width + x) * 4);
const maskOf = (x0: number, y0: number, x1: number, y1: number) => { const m = new Uint8Array(rgba.length); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[(y * width + x) * 4 + 3] = 255; return m; };
const largeMask = maskOf(100, 100, 500, 500), stripMask = maskOf(280, 300, 320, 303);
const box: GeneralImageInspectionRect = { x: 200, y: 200, width: 60, height: 60 };
const asset = (role: 'source' | 'mask', bytes: Uint8Array): GeneralImageAsset => ({ ...encodeGeneralImagePixels(width, height, bytes)!, id: role, name: role, role });
const base: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'selective', intentEpoch: 0, prompt: 'Fix the defect at x 200-260, y 200-260.', source: asset('source', rgba), mask: asset('mask', largeMask), maxCostMicros: cap };

/** The model repaints its whole permitted area red: collateral everywhere inside an oversized mask. */
function reply(mask: Uint8Array, windowed: boolean): Buffer {
  const edited = new Uint8Array(rgba);
  for (let offset = 0; offset < edited.length; offset += 4) { edited[offset + 3] = 255; if (mask[offset + 3]) edited.set([230, 20, 20], offset); }
  const window = windowed ? planGeminiFocusWindow(mask, width, height, carrier, carrier)! : null;
  const sent = window ? prepareGeminiFullFrame(cropGeminiFocusWindow(edited, window), window.mapping) : prepareGeminiFullFrame(edited, createGeminiFrameMapping(width, height, carrier, carrier)!);
  return jpeg.encode({ width: carrier, height: carrier, data: sent }, 100).data;
}
async function run(options: { pasteMode?: 'mask' | 'selective'; collateralGate?: 'off' | 'report'; focusWindow?: 'off' | 'auto'; taskRegions?: GeminiTaskRegions }, mask: Uint8Array, targetRects: readonly GeneralImageInspectionRect[] | undefined, replyBytes: Buffer, prompt = base.prompt) {
  const sent: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => { if (init?.method !== 'POST') return catalog(); sent.push(String(init.body)); return output(replyBytes); });
  const adapter = createExperimentalGeminiFullFrameImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, ...options });
  const identity = await adapter.status(signal());
  const result = await adapter.imageEdit({ ...base, prompt, mask: asset('mask', mask), ...(targetRects ? { targetRects } : {}), imageService: identity }, signal());
  return { identity, result, pixels: decodeGeneralImagePixels(result.pixels)!, raw: sent[0]! };
}
const near = (x: number, y: number, rect: GeneralImageInspectionRect, by: number) => { const dx = Math.max(rect.x - x, 0, x - (rect.x + rect.width - 1)), dy = Math.max(rect.y - y, 0, y - (rect.y + rect.height - 1)); return dx * dx + dy * dy <= by * by; };

describe('Gemini selective paste option', () => {
  it('defaults to the mask paste, keeps the execution identity, and refuses padded carriers and unknown modes', async () => {
    const statusOf = async (pasteMode?: 'mask' | 'selective') => (await createExperimentalGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, fetcher: vi.fn<typeof fetch>(async () => catalog()), pasteMode }).status(signal())).executionRevision;
    expect(await statusOf('selective')).toBe(await statusOf(undefined));
    expect(() => createGeminiImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, pasteMode: 'selective' })).toThrow('selective paste');
    expect(() => createGeminiImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, collateralGate: 'report' })).toThrow('collateral gate');
    expect(() => createExperimentalGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, pasteMode: 'always' as 'mask' })).toThrow('selective paste');
  });
  it('sends the same body and keeps only the cited area of an oversized-mask edit', async () => {
    const replyBytes = reply(largeMask, false);
    const mask = await run({}, largeMask, [box], replyBytes), selective = await run({ pasteMode: 'selective' }, largeMask, [box], replyBytes);
    expect(selective.raw).toBe(mask.raw);
    const { targetDilation } = selectivePasteParameters(width, height);
    let maskModeCollateral = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      expect(selective.pixels[offset + 3]).toBe(rgba[offset + 3]);
      if (!near(x, y, box, targetDilation) || !largeMask[offset + 3] || rgba[offset + 3] === 0) expect(Buffer.from(selective.pixels.subarray(offset, offset + 4)).equals(Buffer.from(rgba.subarray(offset, offset + 4)))).toBe(true);
      if (largeMask[offset + 3] && !near(x, y, box, targetDilation) && mask.pixels[offset] !== rgba[offset]) maskModeCollateral++;
    }
    expect(maskModeCollateral).toBeGreaterThan(100_000);
    const centre = (230 * width + 230) * 4;
    expect(Math.abs(selective.pixels[centre]! - 230)).toBeLessThanOrEqual(12);
    expect(selective.result.measurements).toMatchObject({ selectivePasteVersion: 1 });
    expect(Object.keys(selective.result.measurements).length).toBeLessThanOrEqual(28);
    expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(selective.result)))).toEqual(selective.result);
  }, 30000);
  it('applies the selective paste on the native frame for a focus window and stays inside the mask', async () => {
    const strip = { x: 280, y: 300, width: 10, height: 3 };
    const { pixels } = await run({ pasteMode: 'selective', focusWindow: 'auto' }, stripMask, [strip], reply(stripMask, true));
    let changed = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      expect(pixels[offset + 3]).toBe(rgba[offset + 3]);
      const allowed = stripMask[offset + 3] && near(x, y, strip, selectivePasteParameters(width, height).targetDilation);
      if (!allowed) expect(Buffer.from(pixels.subarray(offset, offset + 4)).equals(Buffer.from(rgba.subarray(offset, offset + 4)))).toBe(true);
      else if (pixels[offset] !== rgba[offset]) changed++;
    }
    expect(changed).toBeGreaterThan(0);
  }, 30000);
  it('reports collateral outside the cited box without changing pixels, and stays silent when off', async () => {
    const replyBytes = reply(largeMask, false);
    const off = await run({}, largeMask, [box], replyBytes), report = await run({ collateralGate: 'report' }, largeMask, [box], replyBytes);
    expect(Buffer.from(report.pixels).equals(Buffer.from(off.pixels))).toBe(true);
    expect(off.result.summary).not.toContain('collateral');
    expect(report.result.summary).toContain('Host collateral check flagged');
    expect(report.result.measurements.collateral_a_task_comparea).toBeGreaterThan(0.02);
    const clean = await run({ collateralGate: 'report', pasteMode: 'selective' }, largeMask, [box], replyBytes);
    expect(clean.result.summary).not.toContain('collateral');
    expect(clean.result.measurements.collateral_a_task_comparea).toBe(0);
  }, 30000);
});

/** One byte per pixel: a 'product' occupying x 120-220, y 320-460 (outside the cited box, inside the large mask). */
const productMask = (() => { const m = new Uint8Array(width * height); for (let y = 320; y < 460; y++) for (let x = 120; x < 220; x++) m[y * width + x] = 1; return m; })();
const regionsOf = (overrides: Partial<GeminiTaskRegions> = {}): GeminiTaskRegions => ({ width, height, products: [productMask], people: [], props: [], recolor: false, oracle: true, ...overrides });
/** The model fixes nothing but re-grades the product: a warm tint (b* up about 8) over the whole product mask. */
function tintReply(): Buffer {
  const edited = new Uint8Array(rgba);
  for (let pixel = 0; pixel < width * height; pixel++) { edited[pixel * 4 + 3] = 255; if (productMask[pixel]) { edited[pixel * 4] = Math.min(255, edited[pixel * 4]! + 8); edited[pixel * 4 + 1] = Math.min(255, edited[pixel * 4 + 1]! + 4); edited[pixel * 4 + 2] = Math.max(0, edited[pixel * 4 + 2]! - 16); } }
  return jpeg.encode({ width: carrier, height: carrier, data: prepareGeminiFullFrame(edited, createGeminiFrameMapping(width, height, carrier, carrier)!) }, 100).data;
}

describe('Gemini task regions (research-only protect paste and full-region gate)', () => {
  it('admits taskRegions only on the full-frame factory', () => {
    expect(() => createGeminiImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, taskRegions: regionsOf() })).toThrow('task regions are not admitted');
    expect(() => createExperimentalGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, taskRegions: regionsOf() })).not.toThrow();
  });
  it('hard-protects the product interior end to end and records the oracle provenance', async () => {
    const replyBytes = tintReply();
    const plain = await run({ pasteMode: 'selective' }, largeMask, undefined, replyBytes, 'Clean the edges.');
    const protectedRun = await run({ pasteMode: 'selective', taskRegions: regionsOf() }, largeMask, undefined, replyBytes, 'Clean the edges.');
    let plainChanged = 0;
    for (let y = 326; y < 454; y++) for (let x = 126; x < 214; x++) {
      const offset = (y * width + x) * 4;
      expect(Buffer.from(protectedRun.pixels.subarray(offset, offset + 4)).equals(Buffer.from(rgba.subarray(offset, offset + 4)))).toBe(true);
      if (plain.pixels[offset + 2] !== rgba[offset + 2]) plainChanged++;
    }
    expect(plainChanged).toBeGreaterThan(5000);
    expect(protectedRun.result.measurements).toMatchObject({ taskRegionsOracle: 1, promptTargetBoxes: 0 });
    expect(protectedRun.result.measurements.selectiveProtectedFraction).toBeCloseTo(88 * 128 / (width * height), 5);
    expect(plain.result.measurements.taskRegionsOracle).toBeUndefined();
    // An integration mask drawn tightly around the product (most of the support inside it, no cited box) keeps it protected.
    const around = maskOf(112, 312, 228, 468);
    const integration = await run({ pasteMode: 'selective', taskRegions: regionsOf() }, around, undefined, replyBytes, 'Clean the edges.');
    expect(integration.result.measurements.selectiveProtectedFraction).toBeCloseTo(88 * 128 / (width * height), 5);
    const offset = (400 * width + 170) * 4;
    expect(Buffer.from(integration.pixels.subarray(offset, offset + 4)).equals(Buffer.from(rgba.subarray(offset, offset + 4)))).toBe(true);
  }, 30000);
  it('ignores and measures task regions whose size does not match the frame', async () => {
    const replyBytes = tintReply();
    const mismatched = await run({ pasteMode: 'selective', collateralGate: 'report', taskRegions: regionsOf({ width: 599 }) }, largeMask, undefined, replyBytes, 'Clean the edges.');
    const plain = await run({ pasteMode: 'selective', collateralGate: 'report' }, largeMask, undefined, replyBytes, 'Clean the edges.');
    expect(Buffer.from(mismatched.pixels).equals(Buffer.from(plain.pixels))).toBe(true);
    expect(mismatched.result.measurements).toMatchObject({ taskRegionsMismatch: 1, collateralGateSkipped: 1 });
    expect(mismatched.result.measurements.taskRegionsOracle).toBeUndefined();
  }, 30000);
  it('flags a product re-grade with taskRegions through the v1 mean-shift metric', async () => {
    const report = await run({ collateralGate: 'report', taskRegions: regionsOf() }, largeMask, [box], tintReply());
    expect(report.result.measurements.collateral_d_meanshift_max).toBeGreaterThan(1.4);
    expect(report.result.measurements).toMatchObject({ collateralFlagged: 1, taskRegionsOracle: 1 });
    expect(report.result.summary).toContain("the whole product's mean colour shifted");
    expect(Object.keys(report.result.measurements).length).toBeLessThanOrEqual(32);
    expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(report.result)))).toEqual(report.result);
    // Selective paste + regions + gate + prompt boxes exceed 32 keys: the cap keeps the protocol's limit and the strong-tier
    // metrics, trimming evidence-tier ones from the end.
    const full = await run({ pasteMode: 'selective', collateralGate: 'report', taskRegions: regionsOf() }, largeMask, undefined, tintReply());
    const keys = Object.keys(full.result.measurements);
    expect(keys).toHaveLength(32);
    expect(keys).toEqual(expect.arrayContaining(['selectiveProtectedFraction', 'taskRegionsOracle', 'promptTargetBoxes', 'collateral_d_meanshift_max', 'collateral_a_task_comparea', 'collateral_c_halo_dL_max']));
    expect(keys).not.toContain('collateral_h_resid');
    expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(full.result)))).toEqual(full.result);
    // Regions without any cited or prompt box: the allowed area is the regions' own, never the paste mask.
    const regionsOnly = await run({ collateralGate: 'report', taskRegions: regionsOf() }, largeMask, undefined, tintReply(), 'Clean the edges.');
    expect(regionsOnly.result.measurements).toMatchObject({ collateralAllowedRegionsOnly: 1, collateralFlagged: 1 });
  }, 30000);
  it('keeps the provenance and the gate verdict and strong tier when a real full key set exceeds the cap', () => {
    // A focus-window call with drift, detail, selective, region and gate keys: 30 keys come before the gate's.
    const leading = ['sourceWidth', 'sourceHeight', 'carrierWidth', 'carrierHeight', 'carrierSourceX', 'carrierSourceY', 'carrierSourceAreaFraction', 'providerOutputWidth', 'providerOutputHeight', 'transportResampled', 'frameMappingVersion', 'sourceToCarrierScaleX', 'sourceToCarrierScaleY', 'focusWindowVersion', 'focusWindowWidth', 'focusWindowHeight', 'driftDeltaEOutsideBefore', 'driftDeltaEOutsideAfter', 'driftCalibrationPixels', 'driftSkipCode', 'detailRestorationVersion', 'detailSourceFraction', 'detailCandidateFraction', 'detailGuardVersion', 'detailGuardRestoredFraction', 'selectivePasteVersion', 'selectiveSupportFraction', 'selectiveProtectedFraction', 'taskRegionsOracle', 'promptTargetBoxes'];
    const gate = ['collateralFlagged', 'collateral_d_meanshift_max', 'collateral_a_task_comparea', 'collateral_c_halo_dL_max', 'collateral_b_tile_max', 'collateral_b_face_mean_max', 'collateral_p_prot_dC', 'collateral_p_metal_absdL', 'collateral_w_pale_area', 'collateral_f_far_p75', 'collateral_h_resid'];
    const full = Object.fromEntries([...leading, ...gate].map((key, index) => [key, index]));
    const capped = capGeminiMeasurements(full);
    const keys = Object.keys(capped);
    expect(keys).toHaveLength(32);
    expect(keys).toEqual(expect.arrayContaining(['taskRegionsOracle', 'collateralFlagged', 'collateral_d_meanshift_max', 'collateral_a_task_comparea', 'collateral_c_halo_dL_max']));
    expect(keys.filter(key => key.startsWith('collateral_')).sort()).toEqual(['collateral_a_task_comparea', 'collateral_c_halo_dL_max', 'collateral_d_meanshift_max']);
    // Original order and values are kept; the reserved keys displace the latest unreserved ones.
    expect(keys).toEqual(Object.keys(full).filter(key => keys.includes(key)));
    for (const key of keys) expect(capped[key]).toBe(full[key]);
    expect(keys).toEqual(expect.arrayContaining(leading.slice(0, 26)));
    // Within the cap nothing changes.
    const small = Object.fromEntries(leading.slice(0, 20).map((key, index) => [key, index]));
    expect(capGeminiMeasurements(small)).toEqual(small);
    expect(Object.keys(capGeminiMeasurements(small))).toEqual(Object.keys(small));
  });
  it('skips the gate, never evaluating against the paste mask, when there are no rects, prompt boxes or regions', async () => {
    const replyBytes = reply(largeMask, false);
    const skipped = await run({ collateralGate: 'report' }, largeMask, undefined, replyBytes, 'Clean the edges.');
    expect(skipped.result.measurements.collateralGateSkipped).toBe(1);
    expect(Object.keys(skipped.result.measurements).some(key => key.startsWith('collateral_'))).toBe(false);
    expect(skipped.result.summary).not.toContain('collateral');
    // The same reply with the box only in the prompt: parsed, used as the allowed region, and the collateral is flagged.
    const prompted = await run({ collateralGate: 'report' }, largeMask, undefined, replyBytes);
    expect(prompted.result.measurements).toMatchObject({ promptTargetBoxes: 1, collateralFlagged: 1 });
    expect(prompted.result.measurements.collateral_a_task_comparea).toBeGreaterThan(0.02);
  }, 30000);
  it('uses prompt boxes as the selective target when the request cites no rects', async () => {
    const replyBytes = reply(largeMask, false);
    const prompted = await run({ pasteMode: 'selective' }, largeMask, undefined, replyBytes);
    const cited = await run({ pasteMode: 'selective' }, largeMask, [{ x: 200, y: 200, width: 61, height: 61 }], replyBytes);
    expect(Buffer.from(prompted.pixels).equals(Buffer.from(cited.pixels))).toBe(true);
    expect(prompted.result.measurements.promptTargetBoxes).toBe(1);
  }, 30000);
});

describe('prompt target boxes', () => {
  it('accepts the three cited forms', () => {
    expect(parsePromptTargetBoxes('Remove the fringe at x=1152-1280, y=40-90 only.', 1300, 1300)).toEqual([{ x: 1152, y: 40, width: 129, height: 51 }]);
    expect(parsePromptTargetBoxes('Fix x 10-20, y 30-35 and x≈40–60, y≈5–9.', 100, 100)).toEqual([{ x: 10, y: 30, width: 11, height: 6 }, { x: 40, y: 5, width: 21, height: 5 }]);
    expect(parsePromptTargetBoxes('Repaint the patch (12, 30, 20, 10).', 100, 100)).toEqual([{ x: 12, y: 30, width: 20, height: 10 }]);
    expect(parsePromptTargetBoxes('Edge to edge x=0-100, y=0-30.', 100, 100)).toEqual([{ x: 0, y: 0, width: 100, height: 31 }]);
  });
  it('rejects the whole set when a box leaves the frame, the union exceeds 40%, or there are more than six', () => {
    expect(parsePromptTargetBoxes('x=10-20, y=10-20 and x=90-140, y=0-10', 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes('(95, 0, 10, 10)', 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes('x=0-70, y=0-60', 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes('x=0-60, y=0-60', 100, 100)).toHaveLength(1);
    expect(parsePromptTargetBoxes(Array.from({ length: 7 }, (_, i) => `x=${i}-${i + 1}, y=0-1`).join('; '), 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes('Make the box 12-20, y wider; no coordinates here.', 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes(undefined, 100, 100)).toEqual([]);
  });
});
