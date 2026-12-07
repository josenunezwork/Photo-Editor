import { expect, it } from 'vitest';
import { composeGenerativeZone, composePaidCarrierResult } from './composePaidCarrierResult';

// Synthetic textured surface: a dark mark in the tight core, a cast-shadow halo ring around it inside the soft zone,
// and a protected print the generated carrier also changes. softZone is a new input: before it existed the protected
// print sat inside the paste mask by construction of this fixture, so its old output is not a defect on main. Pixels are generated here; no photograph is involved.
const width = 192, height = 192;
const inBox = (x: number, y: number, x0: number, x1: number) => x >= x0 && x < x1 && y >= x0 && y < x1;
const isZone = (x: number, y: number) => inBox(x, y, 56, 136);
const isCore = (x: number, y: number) => inBox(x, y, 80, 112);
const isHalo = (x: number, y: number) => inBox(x, y, 70, 122) && !isCore(x, y);
const isProtected = (x: number, y: number) => x >= 60 && x < 66 && y >= 90 && y < 100;
const hash = (x: number, y: number, seed: number) => {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
  return n - Math.floor(n);
};
const tone = (x: number, y: number) => 128 + Math.round(10 * Math.sin(x / 6) + 8 * Math.cos(y / 5));
const noise = (x: number, y: number, seed: number) => Math.round((hash(x, y, seed) - 0.5) * 4);

function raster(pixel: (x: number, y: number) => readonly number[]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
  return data;
}
const grey = (v: number) => [v, v, v, 255];
const source = raster((x, y) => {
  if (isCore(x, y)) return [30, 25, 20, 255];
  const base = tone(x, y) + noise(x, y, 1);
  return grey(isHalo(x, y) ? base - 30 : base);
});
// The generated carrier is the clean surface with independent noise, plus a +40 change on the protected print.
const clean = raster((x, y) => grey(tone(x, y) + noise(x, y, 2) + (isProtected(x, y) ? 40 : 0)));
const plane = (test: (x: number, y: number) => boolean) => {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * width + x] = test(x, y) ? 255 : 0;
  return out;
};
const zone = plane(isZone), core = plane(isCore), protectedPixels = plane(isProtected);
const zoneRgba = new Uint8Array(width * height * 4);
for (let i = 0; i < zone.length; i++) zoneRgba[i * 4 + 3] = zone[i]!;

function audit(output: Uint8Array) {
  let outsideWrites = 0, protectedWrites = 0, keptSoft = 0, softUnchanged = 0, haloError = 0, haloSamples = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    const same = [0, 1, 2, 3].every(c => output[p + c] === source[p + c]);
    if (!isZone(x, y)) outsideWrites += Number(!same);
    if (isProtected(x, y)) protectedWrites += Number(!same);
    // Soft-zone band with no halo, two pixels clear of the halo: generated differs only by noise, so source is kept.
    if (isZone(x, y) && !inBox(x, y, 68, 124) && !isProtected(x, y)) { keptSoft++; softUnchanged += Number(same); }
    if (isHalo(x, y) && !inBox(x, y, 72, 120)) { haloError += Math.abs(output[p]! - tone(x, y)); haloSamples++; }
  }
  return { outsideWrites, protectedWrites, keptSoft, softUnchanged, haloMae: haloError / haloSamples };
}

it('the new softZone input removes a halo outside the core, keeps quiet soft-zone pixels, and leaves protected pixels unwritten', () => {
  const result = composePaidCarrierResult({
    source, frame: clean.slice(), mask: zoneRgba, width, height, target: { source, mask: zoneRgba, width, height },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null, patchKind: 'remove', prompt: 'Remove the mark.',
    softZone: { core, protectedPixels },
  });
  const report = audit(result.pixels);
  expect(report.outsideWrites).toBe(0);
  expect(report.protectedWrites).toBe(0);
  expect(report.softUnchanged).toBe(report.keptSoft);
  expect(report.haloMae).toBeLessThan(6);
  expect(result.measurements.softZoneTaken).toBeGreaterThan(0);
  expect(result.measurements.softZoneKept).toBeGreaterThan(0);
});

it('the shared zone composition drift-corrects a tone-shifted carrier and locks every pixel outside the zone', () => {
  const shifted = clean.map((value, i) => i % 4 === 3 ? value : Math.min(255, value + 3));
  const result = composeGenerativeZone({ source, candidate: shifted, width, height, zone, core, protectedPixels });
  const report = audit(result.pixels);
  expect(result.measurements.outsideWrites).toBe(0);
  expect(report.outsideWrites).toBe(0);
  expect(report.protectedWrites).toBe(0);
  expect(report.haloMae).toBeLessThan(6);
  expect(result.measurements.driftApplied).toBe(1);
  // The core interior lands on the clean tone, not the +3 carrier.
  let error = 0, samples = 0;
  for (let y = 88; y < 104; y++) for (let x = 88; x < 104; x++) { error += result.pixels[(y * width + x) * 4]! - tone(x, y); samples++; }
  expect(Math.abs(error / samples)).toBeLessThan(1.5);
});

it('without a soft zone the Ask composition is unchanged', () => {
  const args = { source, mask: zoneRgba, width, height, target: { source, mask: zoneRgba, width, height },
    focus: null, fullFrame: true, gateMode: 'off' as const, targetRects: null, patchKind: 'remove' as const, prompt: 'Remove the mark.' };
  const plain = composePaidCarrierResult({ ...args, frame: clean.slice() });
  const nullZone = composePaidCarrierResult({ ...args, frame: clean.slice(), softZone: null });
  expect(Buffer.from(nullZone.pixels).equals(Buffer.from(plain.pixels))).toBe(true);
  expect(plain.measurements.softZoneTaken).toBeUndefined();
});
