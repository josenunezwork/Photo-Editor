import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageInspectionRect, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { capGeminiMeasurements, composeGeminiCarrierResult, createExperimentalGeminiFullFrameImageService, createGeminiImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, GEMINI_PASTE_MODES, type GeminiTaskRegions } from './geminiImageService';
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
async function run(options: { pasteMode?: 'mask' | 'selective' | 'protect'; collateralGate?: 'off' | 'report'; focusWindow?: 'off' | 'auto'; taskRegions?: GeminiTaskRegions }, mask: Uint8Array, targetRects: readonly GeneralImageInspectionRect[] | undefined, replyBytes: Buffer, prompt = base.prompt) {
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

describe("Gemini 'protect' paste (mask paste plus ramped interior restoration)", () => {
  const same = (a: Uint8Array, b: Uint8Array, x: number, y: number) => { const o = (y * width + x) * 4; return Buffer.from(a.subarray(o, o + 4)).equals(Buffer.from(b.subarray(o, o + 4))); };
  it('is admitted only on the full-frame factory and sends the same body', async () => {
    expect(GEMINI_PASTE_MODES).toEqual(['mask', 'selective', 'protect']);
    expect(() => createGeminiImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, pasteMode: 'protect' })).toThrow('selective paste');
    expect(() => createExperimentalGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, pasteMode: 'protect' })).not.toThrow();
    const replyBytes = tintReply();
    const mask = await run({}, largeMask, undefined, replyBytes, 'Clean the edges.'), protect = await run({ pasteMode: 'protect', taskRegions: regionsOf() }, largeMask, undefined, replyBytes, 'Clean the edges.');
    expect(protect.raw).toBe(mask.raw);
    expect(protect.identity.executionRevision).toBe(mask.identity.executionRevision);
  }, 30000);
  it('without taskRegions is byte-identical to the mask paste (full frame and focus window, with and without rects)', async () => {
    for (const [m, windowed, rects] of [[largeMask, false, undefined], [largeMask, false, [box]], [stripMask, true, undefined]] as const) {
      const replyBytes = reply(m, windowed);
      const options = windowed ? { focusWindow: 'auto' as const } : {};
      const mask = await run(options, m, rects, replyBytes), protect = await run({ ...options, pasteMode: 'protect' }, m, rects, replyBytes);
      expect(Buffer.from(protect.pixels).equals(Buffer.from(mask.pixels))).toBe(true);
      expect(protect.result.measurements.protectPixelsRestored).toBe(0);
      for (const key of ['protectInstances', 'protectExempted']) expect(protect.result.measurements[key]).toBeUndefined();
    }
  }, 60000);
  it('records the zero counts only when they say something, sparing the 32-key cap', async () => {
    const replyBytes = tintReply();
    // No regions and no prompt box: only the reserved restored-pixel count marks the mode.
    const bare = await run({ pasteMode: 'protect' }, largeMask, undefined, replyBytes, 'Clean the edges.');
    expect(bare.result.measurements.protectPixelsRestored).toBe(0);
    for (const key of ['protectInstances', 'protectExempted', 'promptTargetBoxes']) expect(bare.result.measurements[key]).toBeUndefined();
    // Regions loaded: the prompt-box count is kept (0) because the gate reads those regions.
    const regioned = await run({ pasteMode: 'protect', taskRegions: regionsOf({ products: [] }) }, largeMask, undefined, replyBytes, 'Clean the edges.');
    expect(regioned.result.measurements).toMatchObject({ promptTargetBoxes: 0, protectPixelsRestored: 0 });
    expect(regioned.result.measurements.protectInstances).toBeUndefined();
    // 'selective' keeps its zero prompt-box count unchanged.
    const selective = await run({ pasteMode: 'selective' }, largeMask, undefined, replyBytes, 'Clean the edges.');
    expect(selective.result.measurements.promptTargetBoxes).toBe(0);
  }, 30000);
  it('restores a re-graded product interior while the rim keeps the model pixels', async () => {
    const replyBytes = tintReply();
    const mask = await run({}, largeMask, undefined, replyBytes, 'Clean the edges.'), protect = await run({ pasteMode: 'protect', taskRegions: regionsOf() }, largeMask, undefined, replyBytes, 'Clean the edges.');
    // Product x 120-219, y 320-459; erosion 6 gives the interior x 126-213, weight 1 from x 128.
    let deep = 0;
    for (let y = 328; y < 452; y++) for (let x = 128; x < 212; x++) { if (rgba[(y * width + x) * 4 + 3] === 0) continue; expect(same(protect.pixels, rgba, x, y)).toBe(true); deep++; }
    expect(deep).toBeGreaterThan(9000);
    let rimChanged = 0;
    for (let y = 340; y < 440; y++) for (const x of [121, 122, 123, 124, 125]) { expect(same(protect.pixels, mask.pixels, x, y)).toBe(true); if (!same(mask.pixels, rgba, x, y)) rimChanged++; }
    expect(rimChanged).toBeGreaterThan(400);
    // Outside the product the output is the mask paste's.
    expect(same(protect.pixels, mask.pixels, 300, 200)).toBe(true);
    expect(protect.result.measurements).toMatchObject({ protectInstances: 1, protectExempted: 0, taskRegionsOracle: 1 });
    expect(protect.result.measurements.protectPixelsRestored).toBeGreaterThan(9000);
    expect(protect.result.measurements.selectiveSupportFraction).toBeUndefined();
  }, 30000);
  it('exempts a product a cited box mostly covers', async () => {
    const replyBytes = tintReply(), rects = [{ x: 130, y: 340, width: 70, height: 100 }];
    const mask = await run({}, largeMask, rects, replyBytes, 'Clean the edges.'), protect = await run({ pasteMode: 'protect', taskRegions: regionsOf() }, largeMask, rects, replyBytes, 'Clean the edges.');
    expect(Buffer.from(protect.pixels).equals(Buffer.from(mask.pixels))).toBe(true);
    expect(protect.result.measurements).toMatchObject({ protectInstances: 1, protectExempted: 1, protectPixelsRestored: 0 });
  }, 30000);
  it('protects nothing on a recolor task', async () => {
    const replyBytes = tintReply();
    const mask = await run({}, largeMask, undefined, replyBytes, 'Clean the edges.');
    const recolor = await run({ pasteMode: 'protect', taskRegions: regionsOf({ recolor: true, people: [productMask], props: [productMask] }) }, largeMask, undefined, replyBytes, 'Clean the edges.');
    expect(Buffer.from(recolor.pixels).equals(Buffer.from(mask.pixels))).toBe(true);
    expect(recolor.result.measurements).toMatchObject({ protectPixelsRestored: 0 });
    expect(recolor.result.measurements.protectInstances).toBeUndefined();
  }, 30000);
  it('restores a person at 10 px erosion', async () => {
    const replyBytes = tintReply();
    const mask = await run({}, largeMask, undefined, replyBytes, 'Clean the edges.');
    const person = await run({ pasteMode: 'protect', taskRegions: regionsOf({ products: [], people: [productMask] }) }, largeMask, undefined, replyBytes, 'Clean the edges.');
    // Erosion 10 gives the interior x 130-209: x 127-129 keep the model pixels (erosion 6 would ramp them), x 132+ the source.
    for (let y = 360; y < 420; y++) {
      for (const x of [127, 128, 129]) expect(same(person.pixels, mask.pixels, x, y)).toBe(true);
      if (rgba[(y * width + 132) * 4 + 3]) expect(same(person.pixels, rgba, 132, y)).toBe(true);
    }
    expect(same(mask.pixels, rgba, 128, 400)).toBe(false);
    expect(person.result.measurements).toMatchObject({ protectInstances: 1, protectExempted: 0 });
  }, 30000);
  it('never gates against the paste mask: with no rects, prompt boxes or regions the gate is skipped', async () => {
    const skipped = await run({ pasteMode: 'protect', collateralGate: 'report' }, largeMask, undefined, reply(largeMask, false), 'Clean the edges.');
    expect(skipped.result.measurements.collateralGateSkipped).toBe(1);
    expect(Object.keys(skipped.result.measurements).some(key => key.startsWith('collateral_'))).toBe(false);
  }, 30000);
  it('keeps the reserved protect and smear-lens keys in a 40-key measurement set', () => {
    const full: Record<string, number> = {};
    for (let index = 0; index < 36; index++) full[`m${index}`] = index;
    full.protectInstances = 1; full.protectPixelsRestored = 1234; full.collateral_s_smear = 0.5; full.collateral_g_edge_shift = 2.25;
    expect(Object.keys(full)).toHaveLength(40);
    const capped = capGeminiMeasurements(full);
    expect(Object.keys(capped).length).toBeLessThanOrEqual(32);
    expect(capped).toMatchObject({ protectPixelsRestored: 1234, collateral_s_smear: 0.5, collateral_g_edge_shift: 2.25 });
    expect(Object.keys(capped)).toEqual(Object.keys(full).filter(key => key in capped));
  });
});

describe("'mask' and 'selective' compositions are unchanged by the 'protect' mode", () => {
  const W = 200, H = 150, N = W * H;
  function scene(seed: number): Uint8Array {
    const out = new Uint8Array(N * 4); let s = seed;
    const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
    for (let i = 0; i < N; i++) { const x = i % W, y = (i - x) / W; out.set([(40 + x + Math.floor(r() * 30)) & 255, (60 + y + Math.floor(r() * 30)) & 255, 100 + Math.floor(r() * 60), x === 7 ? 0 : y % 23 === 0 ? 170 : 255], i * 4); }
    return out;
  }
  const source = scene(1);
  const edited = (() => { const o = scene(2); for (let i = 0; i < N; i++) { o[i * 4] = (o[i * 4]! + 90) & 255; o[i * 4 + 3] = 255; } return o; })();
  const rect = (x0: number, y0: number, x1: number, y1: number, rgbaMask = true) => { const m = new Uint8Array(rgbaMask ? N * 4 : N); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { if (rgbaMask) m[(y * W + x) * 4 + 3] = 255; else m[y * W + x] = 1; } return m; };
  const mask = rect(10, 10, 190, 140);
  const regions = (recolor: boolean): GeminiTaskRegions => ({ width: W, height: H, products: [rect(30, 30, 90, 100, false)], people: [rect(120, 20, 170, 120, false)], props: [rect(95, 105, 130, 135, false)], recolor, oracle: true });
  type Composition = Parameters<typeof composeGeminiCarrierResult>[0];
  const compose = (c: Partial<Composition>) => {
    const m = c.mask === undefined ? mask : c.mask;
    const r = composeGeminiCarrierResult({ frame: new Uint8Array(edited), source, mask: m, width: W, height: H, target: { source: new Uint8Array(source), mask: m ? new Uint8Array(m) : null, width: W, height: H }, focus: null, fullFrame: true, driftMode: 'measure', pasteMode: 'mask', gateMode: 'off', targetRects: null, ...c });
    return `${createHash('sha256').update(r.pixels).digest('hex').slice(0, 16)} ${createHash('sha256').update(JSON.stringify(r.measurements) + r.facts).digest('hex').slice(0, 16)}`;
  };
  const cases: Record<string, Partial<Composition>> = {
    maskPlain: { pasteMode: 'mask' },
    maskNoMask: { pasteMode: 'mask', mask: null },
    maskRegions: { pasteMode: 'mask', taskRegions: regions(false) },
    maskGate: { pasteMode: 'mask', gateMode: 'report', targetRects: [{ x: 40, y: 40, width: 30, height: 30 }] },
    maskGateRegions: { pasteMode: 'mask', gateMode: 'report', taskRegions: regions(false) },
    maskGatePrompt: { pasteMode: 'mask', gateMode: 'report', prompt: 'fix x=40-70, y=40-70' },
    selPlain: { pasteMode: 'selective' },
    selRects: { pasteMode: 'selective', targetRects: [{ x: 40, y: 40, width: 30, height: 30 }] },
    selRegions: { pasteMode: 'selective', taskRegions: regions(false) },
    selRegionsRecolor: { pasteMode: 'selective', taskRegions: regions(true) },
    selRegionsPrompt: { pasteMode: 'selective', taskRegions: regions(false), prompt: 'fix x=40-70, y=40-70', gateMode: 'report' },
    selRegionsErode: { pasteMode: 'selective', taskRegions: regions(false), protectErode: { products: 3, props: 3, people: 3 } },
  };
  it('matches golden pixel and measurement hashes taken at 6f5da005e before any protect edit', () => {
    const golden: Record<string, string> = {
      maskPlain: '0a859e87e852e0dc 23d1938d8f57b3c2',
      maskNoMask: 'b1fa0790bca091c9 cbbe0cb1e0ad56c8',
      maskRegions: '0a859e87e852e0dc 0151c6bc4fa78e45',
      maskGate: '0a859e87e852e0dc 430b079e7a41ceb0', // gate 'report' now also measures collateral_s_smear and collateral_g_edge_shift (r2 smear lens); pixels and facts unchanged
      maskGateRegions: '0a859e87e852e0dc 8dcc5b3b61cfc820', // + smear-lens keys, as maskGate
      maskGatePrompt: '0a859e87e852e0dc 71d2c7000459baa8', // + smear-lens keys, as maskGate
      selPlain: '167ea6b192852bdc 4664dc3497ae5f8b',
      selRects: '390a0914743e6b06 daab6d64ccccc4bd',
      selRegions: '8fbbda78655b1f41 255dfe0b53b8f91b',
      selRegionsRecolor: 'a580c0bf64a763b5 c6625f55cb18c0d0',
      selRegionsPrompt: '655c4539cb29bbee 612e01f76ebad3f3', // + smear-lens keys, as maskGate
      selRegionsErode: '02d28ea49adf771e d348439938cfe02f',
    };
    for (const [name, c] of Object.entries(cases)) expect([name, compose(c)]).toEqual([name, golden[name]]);
  });
  it("'protect' without regions has the mask pixels; with them it differs only inside the eroded interiors", () => {
    expect(compose({ pasteMode: 'protect' }).split(' ')[0]).toBe(compose({ pasteMode: 'mask' }).split(' ')[0]);
    expect(compose({ pasteMode: 'protect', taskRegions: regions(true) }).split(' ')[0]).toBe(compose({ pasteMode: 'mask' }).split(' ')[0]);
    expect(compose({ pasteMode: 'protect', taskRegions: regions(false) }).split(' ')[0]).not.toBe(compose({ pasteMode: 'mask' }).split(' ')[0]);
  });
});
