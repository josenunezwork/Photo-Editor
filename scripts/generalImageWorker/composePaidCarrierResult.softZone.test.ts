import { expect, it } from 'vitest';
import { composeGenerativeZone, composePaidCarrierResult, ringGrainScope, weightGenerativeSoftZone } from './composePaidCarrierResult';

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

it('soft-zone weighting fades a cast-shadow tail into the source with no step at the cut (before any seam blend)', () => {
  // A smooth shadow tail falling from 32 levels at the core to 0 inside the zone, on a quiet surface; the carrier is
  // the clean surface with its own noise. The weight ramps from source to generated, so the composite before the seam
  // blend has no ring-to-ring jump beyond the tail's own slope and nothing outside the zone is in the write scope.
  const w = 224, h = 224, c0 = 96, c1 = 128, z0 = 48, z1 = 176, tail = 34;
  const dist = (x: number, y: number) => Math.max(c0 - x, x - (c1 - 1), c0 - y, y - (c1 - 1), 0);
  const flat = (x: number, y: number) => 140 + Math.round(6 * Math.sin(x / 9) + 5 * Math.cos(y / 7));
  const grid = (pixel: (x: number, y: number) => number) => {
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = Math.max(0, Math.min(255, Math.round(pixel(x, y))));
      data.set([v, v, v, 255], (y * w + x) * 4);
    }
    return data;
  };
  const shade = (x: number, y: number) => dist(x, y) === 0 ? 0 : Math.max(0, 32 * (1 - dist(x, y) / tail));
  const src = grid((x, y) => dist(x, y) === 0 ? 40 : flat(x, y) - shade(x, y));
  const gen = grid((x, y) => flat(x, y) + Math.round((hash(x, y, 2) - 0.5) * 3));
  const zonePlane = new Uint8Array(w * h), corePlane = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    zonePlane[y * w + x] = x >= z0 && x < z1 && y >= z0 && y < z1 ? 255 : 0;
    corePlane[y * w + x] = dist(x, y) === 0 ? 255 : 0;
  }
  const weighted = weightGenerativeSoftZone(src, gen, zonePlane, { core: corePlane }, w, h) as ReturnType<typeof weightGenerativeSoftZone> & { generated?: Uint8Array };
  const taken = weighted.generated ?? gen;
  const sum = new Array<number>(tail + 6).fill(0), n = new Array<number>(tail + 6).fill(0);
  let outside = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, out = weighted.write[i] ? taken[i * 4]! : src[i * 4]!;
    if (!zonePlane[i] && weighted.write[i]) outside++;
    const d = dist(x, y);
    if (d >= 1 && d < sum.length && zonePlane[i]) { sum[d]! += flat(x, y) - out; n[d]!++; }
  }
  const profile = sum.map((value, d) => value / Math.max(1, n[d]!));
  let maxJump = 0;
  for (let d = 2; d < profile.length; d++) maxJump = Math.max(maxJump, Math.abs(profile[d]! - profile[d - 1]!));
  expect(outside).toBe(0);
  // The tail itself falls about 0.94 levels per ring.
  expect(maxJump, JSON.stringify(profile.map(v => Math.round(v * 10) / 10))).toBeLessThan(2);
});

it('carries the generated surface across the core rim, so a faint dark outline beside the core leaves no ring', () => {
  // A round sticker core with a 2 px contact-shadow rim just outside it, 5 levels dark: below the 2-sigma soft-zone ramp,
  // so before the rim weight the source rim survived and stepped exactly on the sticker's outline (live sneaker, check 10).
  const cx = 96, cy = 96, r = 24;
  const dist = (x: number, y: number) => Math.hypot(x - cx, y - cy);
  const roundCore = plane((x, y) => dist(x, y) <= r);
  const rimSource = raster((x, y) => {
    const d = dist(x, y);
    if (d <= r) return [200, 30, 30, 255];
    const base = tone(x, y) + noise(x, y, 1);
    return grey(d <= r + 2 ? base - 5 : base);
  });
  const carrier = raster((x, y) => grey(tone(x, y) + noise(x, y, 2) + 2));
  const result = composePaidCarrierResult({
    source: rimSource, frame: carrier.slice(), mask: zoneRgba, width, height, target: { source: rimSource, mask: zoneRgba, width, height },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null, patchKind: 'remove', prompt: 'Remove the sticker.',
    softZone: { core: roundCore, protectedPixels: null },
  });
  // Residual against the clean tone, averaged per band: just inside the core edge, on the rim, and beyond it.
  const band = (lo: number, hi: number) => {
    let sum = 0, count = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const d = dist(x, y);
      if (d > lo && d <= hi) { sum += result.pixels[(y * width + x) * 4]! - tone(x, y); count++; }
    }
    return sum / count;
  };
  const inside = band(r - 4, r), rim = band(r, r + 2), beyond = band(r + 2, r + 5);
  expect(Math.abs(rim - inside)).toBeLessThan(1.5);
  expect(Math.abs(rim - beyond)).toBeLessThan(1.5);
});

it('reads ring-grain statistics outside the whole soft zone and grains only where the scope wrote', () => {
  // Live check 10 (cable photo): with the write scope as the grain mask, its "exterior" was kept source inside the zone
  // (shadow edges); the grain went to quilt mode and stamped dark stipple over the fill.
  const n = 16, lock = new Uint8Array(n * 4), zoneRgba = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { if (i >= 4 && i < 8) lock[i * 4 + 3] = 255; if (i >= 2 && i < 12) zoneRgba[i * 4 + 3] = 255; }
  const restoration = Float32Array.from({ length: n }, () => 0.95);
  const plain = ringGrainScope(lock, null, restoration);
  expect(plain.mask).toBe(lock);
  expect(plain.generatedWeight).toBe(restoration);
  const soft = ringGrainScope(lock, zoneRgba, restoration);
  expect(soft.mask).toBe(zoneRgba);
  expect(Array.from(soft.generatedWeight!).map(v => Math.round(v * 100) / 100)).toEqual(Array.from({ length: n }, (_, i) => i >= 4 && i < 8 ? 0.95 : 0));
  expect(Array.from(ringGrainScope(lock, zoneRgba, undefined).generatedWeight!)).toEqual(Array.from({ length: n }, (_, i) => i >= 4 && i < 8 ? 1 : 0));
});

it('reads the local carrier offset only where carrier and source agree: a shadow leaving the zone does not darken the fill', () => {
  // Live check 10 (cable photo): the plug's shadow ran out of the zone; the source shadow on the ring differs from the
  // carrier by design, and averaging it in stamped a dark block on the zone corner.
  const zoneBox = (x: number, y: number) => inBox(x, y, 40, 152);
  const coreBox = (x: number, y: number) => x >= 70 && x < 110 && y >= 132 && y < 146;
  const shadowOut = (x: number, y: number) => x >= 60 && x < 100 && y >= 140 && y < 170; // crosses the zone's bottom side
  const surface = (x: number, y: number) => tone(x, y) + noise(x, y, 1);
  const src = raster((x, y) => coreBox(x, y) ? [30, 25, 20, 255] : grey(surface(x, y) - (shadowOut(x, y) ? 50 : 0)));
  const carrier = raster((x, y) => grey(tone(x, y) + noise(x, y, 2)));
  const zonePlane = plane(zoneBox);
  const result = weightGenerativeSoftZone(src, carrier, zonePlane, { core: plane(coreBox), protectedPixels: null }, width, height);
  // Written core pixels nearest the shadow keep the carrier's level (no dark pull).
  let pull = 0, n = 0;
  for (let y = 138; y < 146; y++) for (let x = 70; x < 100; x++) { pull += result.generated[(y * width + x) * 4]! - carrier[(y * width + x) * 4]!; n++; }
  expect(Math.abs(pull / n)).toBeLessThan(1.5);
});
