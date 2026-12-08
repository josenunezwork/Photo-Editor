import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageInspectionRect, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { capGeminiMeasurements, composeGeminiCarrierResult, createExperimentalGeminiFullFrameImageService, createGeminiImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, type GeminiTaskRegions } from './geminiImageService';
import { createGeminiFrameMapping, cropGeminiFocusWindow, planGeminiFocusWindow, prepareGeminiFullFrame } from './geminiFrameMapping';
import { parsePromptTargetBoxes } from './targetBoxes';

const model = 'gemini-nano-banana-2.1';
const signal = () => new AbortController().signal;
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
const output = (data: Buffer) => new Response(JSON.stringify({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: data.toString('base64') }] }] }), { status: 200 });
const width = 600, height = 600, carrier = 1024;
const rgba = new Uint8Array(width * height * 4);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set([50 + Math.round(x / 8), 70 + Math.round(y / 8), 110, x === 300 ? 0 : y % 50 === 0 ? 180 : 255], (y * width + x) * 4);
const maskOf = (x0: number, y0: number, x1: number, y1: number) => { const m = new Uint8Array(rgba.length); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[(y * width + x) * 4 + 3] = 255; return m; };
const largeMask = maskOf(100, 100, 500, 500);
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
async function run(options: { collateralGate?: 'off' | 'report'; focusWindow?: 'off' | 'auto'; taskRegions?: GeminiTaskRegions }, mask: Uint8Array, targetRects: readonly GeneralImageInspectionRect[] | undefined, replyBytes: Buffer, prompt = base.prompt) {
  const sent: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => { if (init?.method !== 'POST') return catalog(); sent.push(String(init.body)); return output(replyBytes); });
  const adapter = createExperimentalGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, ...options });
  const identity = await adapter.status(signal());
  const result = await adapter.imageEdit({ ...base, prompt, mask: asset('mask', mask), ...(targetRects ? { targetRects } : {}), imageService: identity }, signal());
  return { identity, result, pixels: decodeGeneralImagePixels(result.pixels)!, raw: sent[0]! };
}

describe('Gemini collateral gate report', () => {
  it('reports collateral outside the cited box without changing pixels, and stays silent when off', async () => {
    const replyBytes = reply(largeMask, false);
    const off = await run({}, largeMask, [box], replyBytes), report = await run({ collateralGate: 'report' }, largeMask, [box], replyBytes);
    expect(Buffer.from(report.pixels).equals(Buffer.from(off.pixels))).toBe(true);
    expect(off.result.summary).not.toContain('collateral');
    expect(report.result.summary).toContain('Host collateral check flagged');
    expect(report.result.measurements.collateral_a_task_comparea).toBeGreaterThan(0.02);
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

describe('Gemini task regions (research-only full-region gate)', () => {
  it('admits taskRegions only on the full-frame factory', () => {
    expect(() => createGeminiImageService({ model, apiKey: 'k', maxCostMicrosPerCall: cap, taskRegions: regionsOf() })).toThrow('task regions are not admitted');
    expect(() => createExperimentalGeminiFullFrameImageService({ model, apiKey: 'k', maxCostMicrosPerCall: cap, taskRegions: regionsOf() })).not.toThrow();
  });
  it('ignores and measures task regions whose size does not match the frame', async () => {
    const replyBytes = tintReply();
    const mismatched = await run({ collateralGate: 'report', taskRegions: regionsOf({ width: 599 }) }, largeMask, undefined, replyBytes, 'Clean the edges.');
    const plain = await run({ collateralGate: 'report' }, largeMask, undefined, replyBytes, 'Clean the edges.');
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

describe('mask composition goldens', () => {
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
  // Masked composition checks exterior-band registration against source; keep source outside the mask for aligned goldens.
  const alignedEdited = (() => {
    const o = new Uint8Array(source);
    for (let i = 0; i < N; i++) {
      if (mask[i * 4 + 3]! > 0) o.set(edited.subarray(i * 4, i * 4 + 4), i * 4);
    }
    return o;
  })();
  const regions = (recolor: boolean): GeminiTaskRegions => ({ width: W, height: H, products: [rect(30, 30, 90, 100, false)], people: [rect(120, 20, 170, 120, false)], props: [rect(95, 105, 130, 135, false)], recolor, oracle: true });
  type Composition = Parameters<typeof composeGeminiCarrierResult>[0];
  const compose = (c: Partial<Composition>) => {
    const m = c.mask === undefined ? mask : c.mask;
    const frame = m ? alignedEdited : edited;
    const r = composeGeminiCarrierResult({ frame: new Uint8Array(frame), source, mask: m, width: W, height: H, target: { source: new Uint8Array(source), mask: m ? new Uint8Array(m) : null, width: W, height: H }, focus: null, fullFrame: true, gateMode: 'off', targetRects: null, ...c });
    if (m) {
      for (let i = 0; i < N; i++) {
        if (m[i * 4 + 3] !== 0) continue;
        const o = i * 4;
        if (r.pixels[o] !== source[o] || r.pixels[o + 1] !== source[o + 1] || r.pixels[o + 2] !== source[o + 2] || r.pixels[o + 3] !== source[o + 3]) {
          throw new Error(`Exterior pixel changed at index ${i}`);
        }
      }
    }
    return `${createHash('sha256').update(r.pixels).digest('hex').slice(0, 16)} ${createHash('sha256').update(JSON.stringify(r.measurements) + r.facts).digest('hex').slice(0, 16)}`;
  };
  const cases: Record<string, Partial<Composition>> = {
    maskPlain: {},
    maskNoMask: { mask: null },
    maskRegions: { taskRegions: regions(false) },
    maskGate: { gateMode: 'report', targetRects: [{ x: 40, y: 40, width: 30, height: 30 }] },
    maskGateRegions: { gateMode: 'report', taskRegions: regions(false) },
    maskGatePrompt: { gateMode: 'report', prompt: 'fix x=40-70, y=40-70' },
  };
  it('rejects a masked candidate whose exterior band does not line up with the source', () => {
    expect(() => composeGeminiCarrierResult({
      frame: new Uint8Array(edited),
      source,
      mask,
      width: W,
      height: H,
      target: { source: new Uint8Array(source), mask: new Uint8Array(mask), width: W, height: H },
      focus: null,
      fullFrame: true,
      gateMode: 'off',
      targetRects: null,
    })).toThrow('The result did not line up with your photo.');
  });
  it('keeps structural pixel goldens and records restoration revision 3 and detail guard revision 2', () => {
    // The masked hashes include the shared linear-light inward blend.
    // Per-channel RGB structural protection in guardLocalDetail prevents re-injecting source noise over the masked R-channel edit;
    // exterior pixels stay bit-for-bit identical to source and unmasked pixels keep b1fa0790bca091c9.
    const golden: Record<string, string> = {
      maskPlain: 'e0198ee7644c9f94 163cb1d15e19fbd9',
      maskNoMask: 'b1fa0790bca091c9 9a15b7a2c202799e',
      maskRegions: 'e0198ee7644c9f94 03022e9bd5f2bc57',
      maskGate: 'e0198ee7644c9f94 0aac3583385b2052',
      maskGateRegions: 'e0198ee7644c9f94 4851fafc11147566',
      maskGatePrompt: 'e0198ee7644c9f94 6a1a03a23cb5d986',
    };
    expect(Object.fromEntries(Object.entries(cases).map(([name, c]) => [name, compose(c)]))).toEqual(golden);
  });
});

it('uses tone preservation after Gemini frame mapping rather than publishing displaced edges', () => {
  const width = 128, height = 128, source = new Uint8Array(width * height * 4), frame = new Uint8Array(source.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const s = x < 64 ? 70 : 170, c = x < 75 ? 90 : 190, at = (y * width + x) * 4;
    source.set([s, s, s, 255], at); frame.set([c, c, c, 255], at);
  }
  const result = composeGeminiCarrierResult({ frame, source, mask: null, width, height, target: { source, mask: null, width, height }, focus: null, fullFrame: true, gateMode: 'off', targetRects: null, prompt: 'TONE EDIT: Add morning light. Keep geometry fixed.' });
  const at = (64 * width + 64) * 4, displaced = (64 * width + 75) * 4;
  expect(result.pixels[at]! - result.pixels[at - 4]!).toBeGreaterThan(50);
  expect(Math.abs(result.pixels[displaced]! - result.pixels[displaced - 4]!)).toBeLessThan(5);
});
