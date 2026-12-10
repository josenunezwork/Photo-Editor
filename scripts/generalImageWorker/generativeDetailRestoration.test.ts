import { describe, expect, it } from 'vitest';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { GENERATIVE_DETAIL_RESTORATION_VERSION, applyGenerativeRingGrain, classifyDetailRestorationIntent, generativePreservationMode, isContourColourSeamIntent, isNoSourceRestoreIntent, restoreGenerativeDetail } from './generativeDetailRestoration';

const size = 256;
const at = (x: number, y: number) => (y * size + x) * 4;
const shade = (value: number) => [value, Math.round(value * 0.9 + 10), Math.round(value * 0.8 + 20)] as const;
const flat = shade(120);
/** Fine 8px product-like texture with a little chroma, opaque everywhere. */
function texture(): Uint8Array {
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { bytes.set(shade(((x >> 3) ^ (y >> 3)) & 1 ? 170 : 70), at(x, y)); bytes[at(x, y) + 3] = 255; }
  return bytes;
}
/** Binomial softening stands in for the codec and model re-render; alpha is untouched. */
function soften(bytes: Uint8Array): Uint8Array {
  const output = new Uint8Array(bytes), clamp = (value: number) => Math.max(0, Math.min(size - 1, value));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let channel = 0; channel < 3; channel++) {
    let sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += (dx ? 1 : 2) * (dy ? 1 : 2) * bytes[at(clamp(x + dx), clamp(y + dy)) + channel]!;
    output[at(x, y) + channel] = Math.round(sum / 16);
  }
  return output;
}
function fill(bytes: Uint8Array, from: number, to: number, color: (x: number, y: number) => readonly number[]): Uint8Array {
  for (let y = from; y < to; y++) for (let x = from; x < to; x++) bytes.set(color(x, y), at(x, y));
  return bytes;
}
const sameRgb = (a: Uint8Array, b: Uint8Array, offset: number) => a[offset] === b[offset] && a[offset + 1] === b[offset + 1] && a[offset + 2] === b[offset + 2];
function region(test: (x: number, y: number) => boolean): number[] {
  const offsets: number[] = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (test(x, y)) offsets.push(at(x, y));
  return offsets;
}
const far = region((x, y) => x < 48 || x >= 208 || y < 48 || y >= 208);
const exactShare = (a: Uint8Array, b: Uint8Array, offsets: readonly number[]) => offsets.filter(offset => sameRgb(a, b, offset)).length / offsets.length;
const meanError = (a: Uint8Array, b: Uint8Array, offsets: readonly number[]) => offsets.reduce((sum, offset) => sum + Math.abs(a[offset]! - b[offset]!) + Math.abs(a[offset + 1]! - b[offset + 1]!) + Math.abs(a[offset + 2]! - b[offset + 2]!), 0) / (offsets.length * 3);
const all = region(() => true);

describe('generative detail restoration', () => {
  it('returns exact source detail where the re-render only softened it, deterministically', () => {
    const source = texture(), candidate = soften(source);
    expect(meanError(candidate, source, all)).toBeGreaterThan(3);
    const first = restoreGenerativeDetail(source, candidate, null, size, size), second = restoreGenerativeDetail(source, candidate, null, size, size);
    expect(Buffer.from(first.pixels).equals(Buffer.from(second.pixels))).toBe(true);
    expect(exactShare(first.pixels, source, all)).toBeGreaterThan(0.95);
    expect(meanError(first.pixels, source, all)).toBeLessThan(1);
    expect(first.measurements.detailRestorationVersion).toBe(GENERATIVE_DETAIL_RESTORATION_VERSION);
    expect(first.measurements.detailSourceFraction).toBeGreaterThan(0.95);
    expect(candidate).toEqual(soften(source));
  });

  it('keeps an intentional local edit exactly and restores detail far from it', () => {
    const source = texture(), candidate = fill(soften(source), 96, 160, () => [200, 40, 40]);
    const result = restoreGenerativeDetail(source, candidate, null, size, size);
    for (const offset of region((x, y) => x >= 104 && x < 152 && y >= 104 && y < 152)) expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
    expect(exactShare(result.pixels, source, far)).toBeGreaterThan(0.95);
    expect(result.measurements.detailCandidateFraction).toBeGreaterThan(0.03);
    expect(result.measurements.detailSourceFraction).toBeGreaterThan(0.5);
  });

  it('carries an intended global tone shift with source high-frequency detail', () => {
    const source = texture(), softened = soften(source), lifted = new Uint8Array(source), candidate = new Uint8Array(softened);
    for (let offset = 0; offset < source.length; offset += 4) for (let channel = 0; channel < 3; channel++) { lifted[offset + channel] = source[offset + channel]! + 25; candidate[offset + channel] = softened[offset + channel]! + 25; }
    const result = restoreGenerativeDetail(source, candidate, null, size, size);
    expect(meanError(result.pixels, lifted, all)).toBeLessThan(2);
    expect(meanError(result.pixels, lifted, all)).toBeLessThan(meanError(candidate, lifted, all) / 2);
    expect(result.measurements.detailSourceFraction).toBeGreaterThan(0.9);
  });

  it('treats requested removal of texture as a change rather than softening', () => {
    const source = texture(), candidate = fill(soften(source), 96, 160, () => flat);
    const result = restoreGenerativeDetail(source, candidate, null, size, size);
    for (const offset of region((x, y) => x >= 108 && x < 148 && y >= 108 && y < 148)) expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
    expect(exactShare(result.pixels, source, far)).toBeGreaterThan(0.95);
  });

  it('keeps detail the model invented where the source had none', () => {
    const pattern = texture(), source = fill(texture(), 96, 160, () => flat);
    const candidate = fill(soften(source), 96, 160, (x, y) => Array.from(pattern.subarray(at(x, y), at(x, y) + 3)));
    const result = restoreGenerativeDetail(source, candidate, null, size, size);
    for (const offset of region((x, y) => x >= 108 && x < 148 && y >= 108 && y < 148)) expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
    expect(exactShare(result.pixels, source, far)).toBeGreaterThan(0.95);
  });

  it('never touches pixels outside mask permission or source alpha and never changes alpha', () => {
    const source = texture();
    for (let y = 0; y < size; y += 3) for (let x = 0; x < size; x += 5) source[at(x, y) + 3] = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) source[at(x, y) + 3] = source[at(x, y) + 3] ? 128 + (x & 127) : 0;
    const mask = new Uint8Array(source.length);
    for (let y = 0; y < size; y++) for (let x = 0; x < 160; x++) mask[at(x, y) + 3] = x < 150 ? 255 : 1;
    const softened = soften(source), candidate = new Uint8Array(source);
    const active = (offset: number) => source[offset + 3] !== 0 && mask[offset + 3] !== 0;
    for (let offset = 0; offset < source.length; offset += 4) if (active(offset)) for (let channel = 0; channel < 3; channel++) candidate[offset + channel] = Math.min(255, softened[offset + channel]! + 25);
    const result = restoreGenerativeDetail(source, candidate, mask, size, size);
    for (let offset = 0; offset < source.length; offset += 4) {
      expect(result.pixels[offset + 3]).toBe(source[offset + 3]);
      if (!active(offset)) expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
    }
  });

  it('leaves tiny editable areas to the candidate, keeps outside pixels exact to source, and reports the bypass', () => {
    const source = texture(), candidate = soften(source), mask = new Uint8Array(source.length);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) mask[at(x, y) + 3] = 255;
    const result = restoreGenerativeDetail(source, candidate, mask, size, size);
    const expected = new Uint8Array(source);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
      const off = at(x, y);
      expected.set(candidate.subarray(off, off + 4), off);
    }
    expect(Buffer.from(result.pixels).equals(Buffer.from(expected))).toBe(true);
    expect(result.pixels).not.toBe(candidate);
    expect(result.measurements).toEqual({ detailRestorationVersion: GENERATIVE_DETAIL_RESTORATION_VERSION, detailSourceFraction: 0, detailCandidateFraction: 1 });
  });

  it('rejects mismatched buffers', () => {
    const source = texture();
    expect(() => restoreGenerativeDetail(source, source.subarray(4), null, size, size)).toThrow('dimensions');
    expect(() => restoreGenerativeDetail(source, source, new Uint8Array(4), size, size)).toThrow('dimensions');
    expect(() => restoreGenerativeDetail(source, source, null, size + 1, size)).toThrow('dimensions');
  });
});


it('keeps every distant native pixel exact for an unmasked local removal despite full-frame softening and colour drift', async () => {
  const source = texture(), candidate = soften(source);
  for (let offset = 0; offset < candidate.length; offset += 4) for (let c = 0; c < 3; c++) candidate[offset + c] += 8;
  fill(candidate, 96, 160, () => [220, 35, 35]);
  const restored = restoreGenerativeDetail(source, candidate, null, size, size, 'local');
  expect(exactShare(restored.pixels, source, far)).toBe(1);
  expect(sameRgb(restored.pixels, candidate, at(128, 128))).toBe(true);
  const { downsampleWholePhotoRgba, createWholePhotoStripCompositor, buildWholePhotoChangePlan } = await import('@/lib/automation/generalImage/wholePhotoScale');
  const native = new Uint8Array(512 * 512 * 4);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const offset = (y * 512 + x) * 4;
    native.set(source.subarray(at(x >> 1, y >> 1), at(x >> 1, y >> 1) + 4), offset);
    native[offset] += (x + y) & 1 ? 3 : -3;
  }
  const working = downsampleWholePhotoRgba(native, 512, 512, size, size);
  const after = new Uint8Array(working);
  for (let offset = 0; offset < after.length; offset += 4) for (let c = 0; c < 3; c++) after[offset + c] += 8;
  fill(after, 96, 160, () => [220, 35, 35]);
  const clean = restoreGenerativeDetail(working, after, null, size, size, 'local').pixels;
  const plan = buildWholePhotoChangePlan(working, clean, size, size, 512, 512);
  const result = createWholePhotoStripCompositor(plan, working, clean, { x: 0, y: 0, width: 512, height: 512 }).compositeStrip(native, 0, 512).compositedStripRgba;
  for (let y = 0; y < 512; y++) expect(result.subarray(y * 512 * 4, (y * 512 + 64) * 4)).toEqual(native.subarray(y * 512 * 4, (y * 512 + 64) * 4));
});

it('transfers light onto source edges even when the provider displaces them', () => {
  const source = texture(), candidate = new Uint8Array(source.length);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    candidate.set(source.subarray(at((x + 5) % size, y), at((x + 5) % size, y) + 4), at(x, y));
    for (let c = 0; c < 3; c++) candidate[at(x, y) + c] += 20;
  }
  const output = restoreGenerativeDetail(source, candidate, null, size, size, 'tone').pixels;
  for (let y = 32; y < size - 32; y++) for (let x = 32; x < size - 32; x++) {
    const beforeEdge = source[at(x, y)]! - source[at(x - 1, y)]!;
    const afterEdge = output[at(x, y)]! - output[at(x - 1, y)]!;
    if (Math.abs(beforeEdge) > 30) expect(Math.sign(afterEdge)).toBe(Math.sign(beforeEdge));
    else expect(Math.abs(afterEdge)).toBeLessThanOrEqual(2);
  }
});

it.each([
  ['LOCAL EDIT: Remove a label, preserve the sunlight.', 'local'],
  ['TONE EDIT: Add sunlight, keep branches fixed.', 'tone'],
  ['STRUCTURAL EDIT: Replace the background with a sunlit kitchen.', 'structural'],
  ['Remove the tag and loop. Preserve the fabric.', 'local'],
  ['Add shafts of soft morning sunlight from upper left through forest fog; keep every tree fixed.', 'tone'],
  ['Replace background with a sunlit kitchen.', 'structural'],
])('chooses preservation intent for %s', (prompt, expected) => {
  expect(generativePreservationMode(prompt)).toBe(expected);
});

it('cleans scattered weak local changes while retaining multiple substantial removals', () => {
  const source = texture(), candidate = soften(source);
  fill(candidate, 80, 112, () => [220, 35, 35]);
  fill(candidate, 144, 176, () => [220, 35, 35]);
  for (let y = 12; y < 24; y++) for (let x = 12; x < 24; x++) for (let c = 0; c < 3; c++) candidate[at(x, y) + c] = source[at(x, y) + c]! + 18;
  const output = restoreGenerativeDetail(source, candidate, null, size, size, 'local').pixels;
  expect(exactShare(output, source, region((x, y) => x < 40 && y < 40))).toBe(1);
  expect(sameRgb(output, candidate, at(96, 96))).toBe(true);
  expect(sameRgb(output, candidate, at(160, 160))).toBe(true);
});

it('uses explicit local mask support even when the intended edit dominates that support', () => {
  const source = texture(), mask = new Uint8Array(source.length), candidate = new Uint8Array(source);
  for (let y = 80; y < 176; y++) for (let x = 80; x < 176; x++) {
    mask[at(x, y) + 3] = 255; candidate.set([220, 35, 35], at(x, y));
  }
  const output = restoreGenerativeDetail(source, candidate, mask, size, size, 'local').pixels;
  expect(sameRgb(output, candidate, at(128, 128))).toBe(true);
  expect(exactShare(output, source, far)).toBe(1);
});

it('matches source-ring camera grain only where generated pixels replaced source detail', () => {
  // Deterministic noisy painted-metal source (~ISO grain sigma ~ 3 L* units).
  let s = 1337;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s / 4294967295) * 2 - 1; };
  const noisySource = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const n = Math.round((rand() + rand() + rand()) * 7.5);
    const v = Math.max(0, Math.min(255, 130 + n));
    noisySource.set([v, Math.max(0, Math.min(255, 135 + n)), Math.max(0, Math.min(255, 140 + n)), 255], at(x, y));
  }
  // Editable mask covers x 32..224, y 32..224; only inner x 96..160, y 96..160 is a smooth AI-erased patch,
  // while the outer band inside the mask merely softened mildly and has source detail restored.
  const mask = new Uint8Array(noisySource.length);
  for (let y = 32; y < 224; y++) for (let x = 32; x < 224; x++) mask[at(x, y) + 3] = 255;
  const blurred = soften(noisySource);
  const candidate = new Uint8Array(noisySource.length);
  for (let i = 0; i < noisySource.length; i++) candidate[i] = i % 4 === 3 ? noisySource[i]! : Math.round(0.6 * noisySource[i]! + 0.4 * blurred[i]!);
  fill(candidate, 96, 160, () => [175, 180, 185]);

  const first = restoreGenerativeDetail(noisySource, candidate, mask, size, size);
  const second = restoreGenerativeDetail(noisySource, candidate, mask, size, size);
  expect(Buffer.from(first.pixels).equals(Buffer.from(second.pixels))).toBe(true);

  const measureHpSigma = (bytes: Uint8Array, x0: number, x1: number, y0: number, y1: number) => {
    const toLin = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    const f = (t: number) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
    const L = (x: number, y: number) => {
      const o = at(x, y);
      const Y = 0.2126729 * toLin(bytes[o]! / 255) + 0.7151522 * toLin(bytes[o + 1]! / 255) + 0.072175 * toLin(bytes[o + 2]! / 255);
      return 116 * f(Y) - 16;
    };
    const vals: number[] = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += L(x + dx, y + dy);
      vals.push(Math.abs(L(x, y) - sum / 9));
    }
    vals.sort((a, b) => a - b);
    return (1.4826 * vals[vals.length >> 1]!) / Math.sqrt(8 / 9);
  };

  const sigmaRing = measureHpSigma(noisySource, 16, 30, 32, 224);
  const sigmaPatchBefore = measureHpSigma(candidate, 108, 148, 108, 148);
  const sigmaPatchAfter = measureHpSigma(first.pixels, 108, 148, 108, 148);
  expect(sigmaRing).toBeGreaterThan(1.5);
  expect(sigmaPatchBefore).toBeLessThan(0.05);
  // Ratio lands near 0.85 within the [0.65, 1.15] target band.
  expect(sigmaPatchAfter / sigmaRing).toBeGreaterThan(0.65);
  expect(sigmaPatchAfter / sigmaRing).toBeLessThan(1.15);

  // Pixels outside mask stay verbatim source, and alpha is untouched everywhere.
  for (let offset = 0; offset < noisySource.length; offset += 4) {
    expect(first.pixels[offset + 3]).toBe(noisySource[offset + 3]);
    if (mask[offset + 3] === 0) expect(sameRgb(first.pixels, noisySource, offset)).toBe(true);
  }
  // Restored-detail band inside mask (far from the smooth generated patch) keeps source pixels without double-graining.
  const restoredBand = region((x, y) => x >= 36 && x < 56 && y >= 64 && y < 192);
  expect(exactShare(first.pixels, noisySource, restoredBand)).toBeGreaterThan(0.95);
});

describe('intent-class and removed-target protection', () => {
  it('never reintroduces source structure inside the target mask for removal, uniform-fill, and recolor intents while preserving outside texture', () => {
    const clean = texture();
    const source = new Uint8Array(clean);
    // Paint a subtle translucent red promotional letter bar across the textured surface inside x=64..192, y=96..144.
    const mask = new Uint8Array(source.length);
    for (let y = 72; y < 184; y++) for (let x = 48; x < 208; x++) mask[at(x, y) + 3] = 255;
    for (let y = 104; y < 140; y++) for (let x = 72; x < 184; x++) {
      const o = at(x, y);
      source[o] = Math.min(255, source[o]! + 26);
      source[o + 1] = Math.max(0, source[o + 1]! - 8);
      source[o + 2] = Math.max(0, source[o + 2]! - 8);
    }
    // Candidate removes the red tint cleanly (with slight model softening) inside the mask + drifts outside the mask.
    const candidate = soften(clean);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const o = at(x, y);
      if (mask[o + 3] === 0) candidate.set([Math.min(255, source[o]! + 12), source[o + 1]!, source[o + 2]!, 255], o);
    }

    for (const prompt of [
      'LOCAL EDIT: Remove the entire diagonal red CUSTOM overlay, including its translucent tint and antialiased edges.',
      'Fill the corner badge region with a solid white backdrop.',
      'Make this locker dark blue. Keep everything else the same.',
    ]) {
      const result = restoreGenerativeDetail(source, candidate, mask, size, size, generativePreservationMode(prompt), { prompt });
      expect(result.measurements.detailSourceFraction).toBe(0);
      expect(result.measurements.detailCandidateFraction).toBe(1);
      // Every pixel inside the target mask keeps the clean candidate with zero red source ghosting.
      for (const offset of region((x, y) => x >= 72 && x < 184 && y >= 104 && y < 140)) {
        expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
      }
      // Every pixel outside the target mask keeps exact source texture.
      expect(exactShare(result.pixels, source, far)).toBe(1);
    }
  });

  it('does not route contact-shadow and warehouse grounding prompts through coarse transferTone (T2 regression)', () => {
    const t2Prompt = 'TONE EDIT: Ground the locker bank in the warehouse using the original photograph. Follow the full visible diagonal where the locker plinth meets the concrete. Add a continuous, soft contact shadow that is darkest immediately against the base and fades smoothly onto the floor, with a subtle spread consistent with the warehouse lighting.';
    expect(generativePreservationMode(t2Prompt)).toBe('structural');

    const source = texture();
    const mask = new Uint8Array(source.length);
    for (let y = 40; y < 216; y++) for (let x = 40; x < 216; x++) mask[at(x, y) + 3] = 255;
    const candidate = new Uint8Array(source);
    // Crisp dark contact shadow band along y=140..158 inside the mask.
    for (let y = 140; y < 158; y++) for (let x = 56; x < 200; x++) {
      const o = at(x, y);
      candidate.set([Math.round(source[o]! * 0.35), Math.round(source[o + 1]! * 0.35), Math.round(source[o + 2]! * 0.35), 255], o);
    }
    const result = restoreGenerativeDetail(source, candidate, mask, size, size, generativePreservationMode(t2Prompt), { prompt: t2Prompt });
    // Model pixels in the contact shadow must be kept, not discarded 100% by transferTone.
    expect(result.measurements.detailCandidateFraction).toBeGreaterThan(0);
    expect(result.measurements.detailSourceFraction).toBeLessThan(1);
    expect(sameRgb(result.pixels, candidate, at(128, 149))).toBe(true);
  });

  it('never restores source pixels belonging to a removed translucent red overlay over dark bronze even without intent options', () => {
    const source = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const seam = y % 32 === 0 ? -12 : 0;
      source.set([68 + seam, 52 + seam, 42 + seam, 255], at(x, y));
    }
    const cleanBronze = new Uint8Array(source);
    // Overlay subtle translucent red letter stroke on dark bronze (small OKLab L delta, clear chroma shift).
    for (let y = 96; y < 160; y++) for (let x = 88; x < 168; x++) {
      const o = at(x, y);
      source[o] = Math.min(255, source[o]! + 44);
      source[o + 1] = Math.max(0, source[o + 1]! - 8);
      source[o + 2] = Math.max(0, source[o + 2]! - 10);
    }
    const mask = new Uint8Array(source.length);
    for (let y = 80; y < 176; y++) for (let x = 72; x < 184; x++) mask[at(x, y) + 3] = 255;

    const result = restoreGenerativeDetail(source, cleanBronze, mask, size, size, 'structural');
    for (const offset of region((x, y) => x >= 92 && x < 164 && y >= 100 && y < 156)) {
      expect(sameRgb(result.pixels, cleanBronze, offset)).toBe(true);
    }
  });

  it('never reintroduces flat source cutout detail inside the target mask for interior-recess, glass, and relighting intents', () => {
    const source = texture();
    const mask = new Uint8Array(source.length);
    for (let y = 48; y < 208; y++) for (let x = 48; x < 208; x++) mask[at(x, y) + 3] = 255;
    // Candidate darkens and softens the recessed interior behind glass while keeping outside-mask drift to verify lock.
    const candidate = soften(source);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const o = at(x, y);
      if (mask[o + 3] > 0) {
        candidate.set([Math.round(candidate[o]! * 0.62), Math.round(candidate[o + 1]! * 0.64), Math.round(candidate[o + 2]! * 0.68), 255], o);
      } else {
        candidate.set([Math.min(255, source[o]! + 14), source[o + 1]!, source[o + 2]!, 255], o);
      }
    }

    const relightPrompts = [
      "The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don't change the people or the room.",
      'LOCAL EDIT: Make the existing contents look like real objects sitting inside the lockers, viewed through clear glass. Rebuild their lighting with soft contact shadows where they meet the interior shelves, recessed side and back shading, and gradual ambient light falloff into each cubby. Add faint, angle-dependent glass reflections. Keep the people and room unchanged.',
      'LOCAL EDIT: Make the contents visible through all locker windows look like real objects sitting inside recessed compartments. Replace the flat, pasted-in appearance with believable interior depth, ambient light falloff into the recesses, and soft contact shadows where items meet the shelves. Give the glazing subtle Fresnel reflections.',
      'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.',
    ];

    expect(isNoSourceRestoreIntent('relight')).toBe(true);
    for (const prompt of relightPrompts) {
      expect(classifyDetailRestorationIntent(prompt)).toBe('relight');
      const result = restoreGenerativeDetail(source, candidate, mask, size, size, generativePreservationMode(prompt), { prompt });
      expect(result.measurements.detailSourceFraction).toBe(0);
      expect(result.measurements.detailCandidateFraction).toBe(1);
      for (const offset of region((x, y) => x >= 56 && x < 200 && y >= 56 && y < 200)) {
        expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
      }
      expect(exactShare(result.pixels, source, far)).toBe(1);
    }

    // Preservation clauses or unrelated structural edits must NOT be misclassified as relighting.
    expect(classifyDetailRestorationIntent('Sharpen the wooden table. Do not change the lighting or glass behind it.')).toBe('structural');
    expect(classifyDetailRestorationIntent('Sharpen the fabric without changing the lighting.')).toBe('structural');
    expect(classifyDetailRestorationIntent('STRUCTURAL EDIT: Replace the background with a sunlit kitchen.')).toBe('structural');
    expect(classifyDetailRestorationIntent('TONE EDIT: Add sunlight, keep branches fixed.')).toBe('tone');
  });
});

it('restores missing exterior grain for every no-source intent without copying the covered subject', () => {
  let state = 87;
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000 - 0.5;
  };
  const source = new Uint8Array(size * size * 4);
  const mask = new Uint8Array(source.length);
  fill(source, 0, size, () => {
    const value = 141 + Math.round(13 * (rand() + rand() + rand() + rand()));
    return [value, value, value, 255];
  });
  const alternate = source.slice(), candidate = source.slice();
  const inside = region((x, y) => x >= 68 && x < 188 && y >= 56 && y < 200
    && !(x >= 68 && x < 78 && y >= 94 && y < 162));
  for (const o of inside) {
    mask[o + 3] = 255;
    source.set([211, 44, 69, 255], o);
    alternate.set([26, 190, 217, 255], o);
    candidate.set([141, 141, 141, 255], o);
  }
  const touching = region((x, y) => x >= 68 && x < 78 && y >= 94 && y < 162);
  expect(touching.length).toBeGreaterThan(0);
  let triggered = 0, reached = 0;
  for (const intent of ['removal', 'uniform-fill', 'recolor', 'relight'] as const) {
    reached++;
    const result = restoreGenerativeDetail(source, candidate, mask, size, size, 'local', { intent });
    const replay = restoreGenerativeDetail(alternate, candidate, mask, size, size, 'local', { intent });
    const writes = inside.length - exactShare(result.pixels, candidate, inside) * inside.length;
    expect(writes).toBeGreaterThan(inside.length * 0.8);
    triggered += Number(writes > 0);
    expect(Buffer.from(result.pixels).equals(Buffer.from(replay.pixels))).toBe(true);
    expect(result.measurements.detailSourceFraction).toBe(0);
    let collateral = 0;
    for (let o = 0; o < source.length; o += 4) {
      if (mask[o + 3] === 0) for (let c = 0; c < 4; c++) collateral += Number(result.pixels[o + c] !== source[o + c]);
      else collateral += Number(result.pixels[o] !== result.pixels[o + 1]
        || result.pixels[o + 1] !== result.pixels[o + 2] || result.pixels[o + 3] !== 255);
    }
    expect(collateral).toBe(0);
  }
  console.info(`restoreGenerativeDetail reached=${reached} triggered=${triggered} adversarialRejected=${touching.length * reached}`);
});

it('retains removal grain through paid carrier admission and inward lock without a provider call', () => {
  let seed = 229;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000 - 0.5;
  };
  const source = fill(new Uint8Array(size * size * 4), 0, size, () => {
    const value = 138 + Math.round(9 * (random() + random() + random() + random()));
    return [value, value, value, 255];
  });
  const frame = source.slice(), mask = new Uint8Array(source.length);
  const inside = region((x, y) => x >= 64 && x < 192 && y >= 64 && y < 192);
  const core = region((x, y) => x >= 80 && x < 176 && y >= 80 && y < 176);
  for (const o of inside) {
    mask[o + 3] = 255;
    frame.set([138, 138, 138, 255], o);
  }
  for (const o of core) source.set([189, 58, 76, 255], o);
  let checkpoints = 0;
  const result = composePaidCarrierResult({
    source, frame, mask, width: size, height: size, target: { source, mask, width: size, height: size },
    focus: null, fullFrame: true, regionalPatch: true, gateMode: 'off', targetRects: null, prompt: 'Remove the red decal.',
    checkpoint: () => { checkpoints++; },
  });
  expect(checkpoints).toBe(1);
  expect(result.measurements.outsideFeatherMaxDelta).toBe(0);
  expect(result.measurements.hallucinationChecksRun).toBe(1);
  const levels = new Set(core.map(o => result.pixels[o]));
  expect(levels.size).toBeGreaterThan(8);
  expect(core.every(o => result.pixels[o] === result.pixels[o + 1] && result.pixels[o] === result.pixels[o + 2])).toBe(true);
  const outside = all.filter(o => mask[o + 3] === 0);
  expect(exactShare(result.pixels, source, outside)).toBe(1);
  console.info(`paid carrier reached=${checkpoints} triggered=${levels.size} adversarialRejected=${outside.length}`);
});

it('routes contour-colour seam refinement for relight, harmonize and repair while keeping removal and add on standard Poisson', () => {
  const contourPrompts = [
    'Harmonize the pasted layer with the surround.',
    'Repair the silhouette notch and seam step inside the mask.',
    'Relight the objects inside the locker.',
    'Match the surrounding tone and lighting inside the mask.',
  ];
  const standardPrompts = [
    'Remove the diagonal red text inside the mask.',
    'Fill the corner badge region with a solid white backdrop.',
    'Recolor the locker door navy blue.',
    'Add a small brass label onto the door.',
    'Sharpen the wooden table. Do not change the lighting or repair the border.',
  ];
  let triggered = 0, adversarialRejected = 0;
  for (const prompt of contourPrompts) {
    expect(isContourColourSeamIntent(prompt)).toBe(true);
    triggered++;
  }
  for (const prompt of standardPrompts) {
    expect(isContourColourSeamIntent(prompt)).toBe(false);
    adversarialRejected++;
  }
  console.info(`contourIntent reached=${contourPrompts.length + standardPrompts.length} triggered=${triggered} adversarialRejected=${adversarialRejected}`);
});

it('restores spectral grain on small (<1024 px) masked repair patches with PhotoPhysicsProfile.sigmaFlat and zero ghosting', () => {
  let state = 409;
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000 - 0.5;
  };
  const source = new Uint8Array(size * size * 4);
  const mask = new Uint8Array(source.length);
  fill(source, 0, size, () => {
    const v = 142 + Math.round((rand() + rand() + rand()) * 4);
    return [v, v, v, 255];
  });
  const candidate = source.slice();
  // 78 x 12 = 936 px (< MIN_ACTIVE_PIXELS=1024) matching wiped-grain-and-rim-halo dimensions.
  const patchPixels = region((x, y) => x >= 88 && x < 166 && y >= 117 && y < 129);
  expect(patchPixels.length).toBeLessThan(1024);
  for (const o of patchPixels) {
    mask[o + 3] = 255;
    source.set([220, 42, 42, 255], o);
    candidate.set([142, 142, 142, 255], o);
  }
  const result = restoreGenerativeDetail(source, candidate, mask, size, size, 'local', {
    prompt: 'Repair the wiped grain inside the mask.',
    physics: { sigmaFlat: 0.6 },
  });
  expect(result.measurements.detailSourceFraction).toBe(0);
  expect(result.grain?.method).toBe('spectral');
  expect(result.grain?.changedPixels).toBeGreaterThan(500);
  // Zero red source ghosting inside mask and zero change outside mask.
  let outsideChecked = 0;
  for (let o = 0; o < source.length; o += 4) {
    if (mask[o + 3] === 0) {
      outsideChecked++;
      for (let c = 0; c < 4; c++) expect(result.pixels[o + c]).toBe(source[o + c]);
    } else {
      expect(result.pixels[o]).toBe(result.pixels[o + 1]);
      expect(result.pixels[o + 1]).toBe(result.pixels[o + 2]);
      expect(result.pixels[o + 3]).toBe(255);
    }
  }
  console.info(`smallPatchGrain reached=${patchPixels.length} triggered=${result.grain?.changedPixels ?? 0} adversarialRejected=${outsideChecked}`);
});

describe('applyGenerativeRingGrain', () => {
  // A flat written fill on a dark surface whose exterior ring is either camera noise (about sigmaFlat) or surface
  // texture several times stronger (live check w6: a widened removal zone left only textured wood in the ring, and
  // the "grain" synthesized from it speckled the dark dresser).
  const side = 128, inside = (x: number, y: number) => x >= 32 && x < 96 && y >= 32 && y < 96;
  const gauss = (seed: number) => { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; const u = s / 2147483648; s = (s * 1103515245 + 12345) % 2147483648; const v = s / 2147483648; return Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * v); }; };
  function scene(ringSigmaLevels: number) {
    const random = gauss(7), source = new Uint8Array(side * side * 4), mask = new Uint8Array(side * side * 4);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const i = (y * side + x) * 4, v = Math.round(50 + ringSigmaLevels * random());
      source.set([v, v, v, 255], i);
      if (inside(x, y)) { source.set([200, 200, 200, 255], i); mask[i + 3] = 255; }
    }
    const output = new Uint8Array(source);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) if (inside(x, y)) output.set([50, 50, 50, 255], (y * side + x) * 4);
    return { source, output, mask };
  }
  it('adds camera-like grain when the ring holds noise about the photo\'s flat sigma', () => {
    const { source, output, mask } = scene(1.2);
    expect(applyGenerativeRingGrain(source, output, mask, side, side, { physics: { sigmaFlat: 1 }, exposureShift: true }).addedSigma).toBeGreaterThan(0);
  });
  it('adds no grain when the ring is texture far above the photo\'s flat sigma', () => {
    const { source, output, mask } = scene(6);
    const before = output.slice();
    const grain = applyGenerativeRingGrain(source, output, mask, side, side, { physics: { sigmaFlat: 1 }, exposureShift: true });
    expect(grain.addedSigma).toBe(0);
    expect(output).toEqual(before);
  });
});
