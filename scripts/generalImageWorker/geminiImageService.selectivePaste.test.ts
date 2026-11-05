import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageInspectionRect, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createExperimentalGeminiFullFrameImageService, createGeminiImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap } from './geminiImageService';
import { createGeminiFrameMapping, cropGeminiFocusWindow, planGeminiFocusWindow, prepareGeminiFullFrame } from './geminiFrameMapping';
import { selectivePasteParameters } from './selectivePaste';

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
async function run(options: { pasteMode?: 'mask' | 'selective'; collateralGate?: 'off' | 'report'; focusWindow?: 'off' | 'auto' }, mask: Uint8Array, targetRects: readonly GeneralImageInspectionRect[] | undefined, replyBytes: Buffer) {
  const sent: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => { if (init?.method !== 'POST') return catalog(); sent.push(String(init.body)); return output(replyBytes); });
  const adapter = createExperimentalGeminiFullFrameImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, ...options });
  const identity = await adapter.status(signal());
  const result = await adapter.imageEdit({ ...base, mask: asset('mask', mask), ...(targetRects ? { targetRects } : {}), imageService: identity }, signal());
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
    expect(report.result.measurements.collateralOutsideAreaFraction).toBeGreaterThan(0.02);
    const clean = await run({ collateralGate: 'report', pasteMode: 'selective' }, largeMask, [box], replyBytes);
    expect(clean.result.summary).not.toContain('collateral');
    expect(clean.result.measurements.collateralOutsideAreaFraction).toBe(0);
  }, 30000);
});
