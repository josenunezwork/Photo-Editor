import { describe, expect, it } from 'vitest';
import { registerPaidRemovalZone, type PaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { generativeSourcePlugin } from '@/lib/automation/generalImage/sources/generativeSource';
import type { GenerativeSourceRequest } from '@/lib/automation/generalImage/sources/types';
import { composePaidCarrierResult } from './composePaidCarrierResult';

// Synthetic only: a studio surface (low noise) with a dark mark in the core and a smooth cast-shadow tail that fades
// from 32 levels at the core to 0 well inside the soft zone. The paid return is the clean surface. The whole path is
// run: the generative source asks the port, the port composes like the worker (composePaidCarrierResult), and the
// source returns the crop. The soft zone must fade the tail from generated to source without a step, write nothing
// outside the zone and nothing on protected pixels.
const width = 224, height = 224;
const C0 = 96, C1 = 128, Z0 = 48, Z1 = 176, TAIL = 34;
const hash = (x: number, y: number, seed: number) => {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
  return n - Math.floor(n);
};
const tone = (x: number, y: number) => 140 + Math.round(6 * Math.sin(x / 9) + 5 * Math.cos(y / 7));
const noise = (x: number, y: number, seed: number, amplitude = 3) => Math.round((hash(x, y, seed) - 0.5) * amplitude);
const coreDistance = (x: number, y: number) => Math.max(C0 - x, x - (C1 - 1), C0 - y, y - (C1 - 1), 0);
const inZone = (x: number, y: number) => x >= Z0 && x < Z1 && y >= Z0 && y < Z1 && !isProtected(x, y);
const inCore = (x: number, y: number) => coreDistance(x, y) === 0;
const isProtected = (x: number, y: number) => x >= 52 && x < 60 && y >= 100 && y < 120;
const shadow = (x: number, y: number) => inCore(x, y) ? 0 : Math.max(0, 32 * (1 - coreDistance(x, y) / TAIL));

function raster(pixel: (x: number, y: number) => number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = Math.max(0, Math.min(255, Math.round(pixel(x, y))));
    data.set([v, v, v, 255], (y * width + x) * 4);
  }
  return data;
}
const source = raster((x, y) => inCore(x, y) ? 40 : tone(x, y) + noise(x, y, 1) - shadow(x, y));
// The carrier also changes the protected print by +40: only the zone (which excludes it) may be written.
const carrier = (amplitude: number) => raster((x, y) => tone(x, y) + noise(x, y, 2, amplitude) + (isProtected(x, y) ? 40 : 0));
const plane = (test: (x: number, y: number) => boolean) => {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * width + x] = test(x, y) ? 255 : 0;
  return out;
};
const roi = { x: 0, y: 0, width, height };
const removalZone: PaidRemovalZone = Object.freeze({
  roi, frameSize: { width, height }, bounds: { x: Z0, y: Z0, width: Z1 - Z0, height: Z1 - Z0 }, haloPx: 16,
  core: plane(inCore), zone: plane(inZone), protect: plane(isProtected),
});

async function runPipeline(clean: Uint8Array): Promise<{ crop: RgbCrop; measurements: Record<string, number>; request: GenerativeSourceRequest }> {
  const layerSource = { generative: { prompt: 'Remove the dark mark.', refs: [] } } as Source;
  registerPaidRemovalZone(layerSource, removalZone);
  let measurements: Record<string, number> = {};
  let sent = null as GenerativeSourceRequest | null;
  const rgbCrop: RgbCrop = Object.freeze({ width, height, roi, data: source.slice() });
  const crop = await generativeSourcePlugin.execute(layerSource, rgbCrop, removalZone.zone, new Uint8Array(width * height), {
    runGenerative: async request => {
      sent = request;
      const mask = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i++) mask[i * 4 + 3] = request.alpha[i]!;
      const softZone = request.softZone ? { core: request.softZone.core, protectedPixels: request.softZone.protect } : undefined;
      const composed = composePaidCarrierResult({
        source, frame: clean.slice(), mask, width, height, target: { source, mask, width, height },
        focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'remove',
        prompt: request.prompt, ...(softZone ? { softZone } : {}),
      });
      measurements = composed.measurements;
      return Object.freeze({ width, height, roi, data: composed.pixels });
    },
  });
  return { crop, measurements, request: sent! };
}

/** Mean remaining shadow (tone minus output) on each ring at core distance d: noise averages out over the ring. */
function tailProfile(output: Uint8Array): number[] {
  const sum = new Array<number>(TAIL + 8).fill(0), count = new Array<number>(TAIL + 8).fill(0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const d = coreDistance(x, y);
    if (d < 1 || d >= sum.length || !inZone(x, y)) continue;
    sum[d]! += tone(x, y) - output[(y * width + x) * 4]!;
    count[d]!++;
  }
  return sum.map((value, d) => value / Math.max(1, count[d]!));
}

// Carrier noise 3 is a quiet studio return; 16 is a noisy JPEG carrier, where a per-pixel 3-sigma rule left the tail in.
describe.each([3, 16])('carrier noise amplitude %i', amplitude => it('a paid soft-zone shadow tail fades into the source without a step; outside and protected pixels stay byte-identical', async () => {
  const { crop, measurements, request } = await runPipeline(carrier(amplitude));
  const profile = tailProfile(crop.data);
  let maxJump = 0;
  for (let d = 2; d < profile.length; d++) maxJump = Math.max(maxJump, Math.abs(profile[d]! - profile[d - 1]!));
  // The tail itself falls about 0.94 levels per ring; a jump well beyond that is a cut stamped by the weighting.
  expect(maxJump, JSON.stringify(profile.map(v => Math.round(v * 10) / 10))).toBeLessThan(2);
  // And the tail is removed, not left in: at most a level or two remains on any ring.
  expect(Math.max(...profile.map(Math.abs))).toBeLessThan(2);
  let outsideWrites = 0, protectedWrites = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    const changed = [0, 1, 2, 3].some(c => crop.data[p + c] !== source[p + c]);
    if (isProtected(x, y)) protectedWrites += Number(changed);
    else if (!inZone(x, y)) outsideWrites += Number(changed);
  }
  expect(outsideWrites).toBe(0);
  expect(protectedWrites).toBe(0);
  // The worker measured carrier ring noise before its pixel lock, so the noise estimate is real.
  expect(request.softZone).toBeDefined();
  expect(measurements.softZoneRingSamples).toBeGreaterThanOrEqual(64);
}));
