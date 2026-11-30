import { expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { createOpenAIImageService } from './openAIImageService';

const side = 128;
const padding = (1024 - side) / 2;
const source = new Uint8Array(side * side * 4);
const clean = new Uint8Array(source.length);
const mask = new Uint8Array(source.length);
for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
  const at = (y * side + x) * 4;
  const tone = Math.round(115 + 31 * Math.sin(x * 0.59 + y * 0.44) + 23 * Math.cos(x * 0.26 - y * 0.8));
  clean.set([tone, tone - 10, tone - 18, 255], at);
  const marked = x >= 46 && x < 82 && y >= 46 && y < 82 && !(x === 46 && y === 59);
  if (marked) mask[at + 3] = 255;
  source.set(marked && x >= 49 && x < 79 && y >= 49 && y < 79 ? [210, 13, 40, 255] : clean.subarray(at, at + 4), at);
}

function asset(role: 'source' | 'mask', bytes: Uint8Array): GeneralImageAsset {
  return { id: role, name: role, role, ...encodeGeneralImagePixels(side, side, bytes)! };
}

function adapter(shift: number, toneOffset: number, rawNeighbour: boolean) {
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    const image = (init?.body as FormData).get('image[]') as File;
    const uploaded = await decodePngPixels(new Uint8Array(await image.arrayBuffer()));
    expect([uploaded.width, uploaded.height]).toEqual([1024, 1024]);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const from = (y * side + Math.max(0, Math.min(side - 1, x - shift))) * 4;
      const at = ((y + padding) * 1024 + x + padding) * 4;
      for (let c = 0; c < 3; c++) uploaded.data[at + c] = clean[from + c]! + toneOffset;
      if (rawNeighbour && x === 45 && y === 59) uploaded.data.set([240, 40, 45, 255], at);
    }
    return Response.json({ data: [{ b64_json: Buffer.from(encodeRgba8Png(uploaded)).toString('base64') }] });
  });
  return {
    fetcher,
    run: () => createOpenAIImageService({ apiKey: 'fixture-key', fetcher, maxCostMicrosPerCall: 500_000 }).imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'paid-return', intentEpoch: 0, prompt: 'Remove the printed mark. Continue the adjacent textured surface.',
      source: asset('source', source), mask: asset('mask', mask), maxCostMicros: 500_000,
    }, new AbortController().signal),
  };
}

it.each([
  { name: 'aligned truth', shift: 0, toneOffset: 0, rawNeighbour: false },
  { name: 'two-pixel carrier shift', shift: 2, toneOffset: 0, rawNeighbour: false },
  { name: 'mild exposure drift', shift: 0, toneOffset: 5, rawNeighbour: false },
  { name: 'tampered exterior neighbour', shift: 0, toneOffset: 0, rawNeighbour: true },
])('routes $name through registration, ring calibration, spill checking and pixel lock', async ({ shift, toneOffset, rawNeighbour }) => {
  const { fetcher, run } = adapter(shift, toneOffset, rawNeighbour);
  const result = await run();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(result.measurements).toMatchObject({ carrierRegistrationChecked: 1, boundarySpillChecked: 1, outsideFeatherMaxDelta: 0 });
  expect(result.measurements.driftCalibrationPixels).toBeGreaterThan(0);
  if (shift) expect(result.measurements.registrationShiftX).toBeCloseTo(shift, 1);
  if (toneOffset) expect(result.measurements.driftDeltaEOutsideAfter).toBeLessThan(result.measurements.driftDeltaEOutsideBefore!);
  const bytes = decodeGeneralImagePixels(result.pixels)!;
  let outsideChanges = 0;
  let insideError = 0;
  let insideSamples = 0;
  for (let at = 0; at < bytes.length; at += 4) {
    expect(bytes[at + 3]).toBe(source[at + 3]);
    if (!mask[at + 3]) {
      if (bytes[at] !== source[at] || bytes[at + 1] !== source[at + 1] || bytes[at + 2] !== source[at + 2]) outsideChanges++;
    } else {
      for (let channel = 0; channel < 3; channel++) insideError += Math.abs(bytes[at + channel]! - clean[at + channel]!);
      insideSamples += 3;
    }
  }
  expect(outsideChanges).toBe(0);
  expect(insideError / insideSamples).toBeLessThan(3);
});
