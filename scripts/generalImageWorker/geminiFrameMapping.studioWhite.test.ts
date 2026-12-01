import { expect, it } from 'vitest';
import {
  alignCandidateToSourceOutsideMask,
  createCanonicalApprovedRegion,
  GeneralImagePixelLockViolationError,
  inwardFeatherWeights,
  verifyCandidatePixelLock,
  verifyDocumentStripsAgainstCanonicalRegion,
} from '@/lib/automation/generalImage/pixelLock';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { registerGeminiCarrierFrame } from './geminiFrameMapping';

const width = 320, height = 256;
const mask = new Uint8Array(width * height * 4);
for (let y = 40; y < 216; y++) for (let x = 50; x < 270; x++) {
  // A protected hardware island inside the edit and a one-pixel strip on its border.
  if (!(x >= 222 && x < 229 && y >= 88 && y < 96) && x !== 83) mask[(y * width + x) * 4 + 3] = 255;
}
const clamp = (value: number) => Math.max(0, Math.min(1, value));

function render(dx = 0, dy = 0, scaleX = 1, scaleY = 1, angle = 0, edited = false, otherScene = false): Uint8Array {
  const result = new Uint8Array(width * height * 4);
  const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x - 159.5 - dx) / scaleX, v = (y - 127.5 - dy) / scaleY;
    const sx = u * cos + v * sin + 159.5, sy = v * cos - u * sin + 127.5;
    const edge = Math.min(sx - 42, 277 - sx, sy - 32, 223 - sy) - (otherScene ? 13 : 0);
    const steel = 120 + 18 * Math.sin(sx / 7 + sy / 13) + 11 * Math.cos(sx / 11 - sy / 4);
    const rim = steel + 34 * clamp((8 - edge) / 3);
    const plate = rim + 10 * clamp((edge - 6) / 3);
    const edit = edited && sx > 118 && sx < 208 && sy > 108 && sy < 158 ? 12 : 0;
    const index = (y * width + x) * 4;
    const coverage = clamp((edge + 1.5) / 3);
    result.set([0, 5, 10].map(channel => Math.round(255 + coverage * (plate + edit + channel - 255))).concat(255), index);
  }
  return result;
}

const source = render();
function register(candidate: Uint8Array, reference = source) {
  return registerGeminiCarrierFrame({
    candidate, reference, mask, mapping: null, requireFarAgreement: true,
    candidateWidth: width, candidateHeight: height, targetWidth: width, targetHeight: height,
  });
}

function compose(frame: Uint8Array, carrierRegistration?: ReturnType<typeof register>) {
  return composePaidCarrierResult({ frame, source, mask, width, height, regionalPatch: true, fullFrame: true,
    target: { source, mask, width, height }, focus: null, targetRects: null, gateMode: 'off',
    prompt: 'Change the surface tone inside the marked area.', carrierRegistration });
}

it('recovers narrow studio-white rims with independent axis scaling and large translations', () => {
  const cases = [
    [-18, -18], [-18, -5], [-18, 6], [-18, 18], [-12, -16],
    [-12, 14], [-6, -18], [-6, 18], [-3, 2], [0, -12],
    [0, 0], [0, 12], [4, -8], [6, -18], [6, 18],
    [12, -14], [12, 16], [18, -18], [18, 5], [18, 18],
  ] as const;
  let reached = 0, recovered = 0, worstTexturedMeanResidual = 0;
  for (const [dx, dy] of cases) {
    const fit = register(render(dx, dy, 0.96, 1.03));
    if (fit.anchorCount > 0) reached++;
    if (!fit.reRegistered || Math.abs(fit.shiftX - dx) > 0.5 || Math.abs(fit.shiftY - dy) > 0.5
      || Math.abs(fit.scaleX - 0.96) > 0.004 || Math.abs(fit.scaleY - 1.03) > 0.004) continue;
    const aligned = alignCandidateToSourceOutsideMask(source, fit.pixels, mask, width, height, 0);
    if (!aligned.ok) continue;
    worstTexturedMeanResidual = Math.max(worstTexturedMeanResidual, aligned.texturedMeanResidual);
    recovered++;
  }
  console.info('registerGeminiCarrierFrame studio-white', { reached, triggered: recovered, worstTexturedMeanResidual });
  expect(reached).toBe(cases.length);
  expect(recovered / cases.length).toBeGreaterThanOrEqual(0.95);
  expect(worstTexturedMeanResidual).toBeLessThanOrEqual(6);
});

it('leaves an aligned reply byte-identical', () => {
  const candidate = render(0, 0, 1, 1, 0, true);
  const fit = register(candidate);
  expect(fit.reRegistered).toBe(false);
  expect(Buffer.compare(Buffer.from(fit.pixels), Buffer.from(candidate))).toBe(0);
});

it('refuses rotated and mismatched scenes through composition', () => {
  const replies = [render(11, -17, 0.96, 1.03, 2), render(-10, 12, 1, 1, -2), render(0, 0, 1, 1, 5),
    render(0, 0, 1, 1, 0, false, true)];
  let reached = 0, adversarialRejected = 0;
  for (const reply of replies) {
    const fit = register(reply);
    if (fit.anchorCount > 0) reached++;
    expect(fit.reRegistered).toBe(false);
    expect(() => compose(fit.pixels, fit)).toThrow(expect.objectContaining({ reason: 'misaligned-candidate' }));
    adversarialRejected++;
  }
  console.info('composePaidCarrierResult studio-white adversaries', { reached, adversarialRejected });
  expect(adversarialRejected).toBe(replies.length);
});

it('composes a registered edit with exact protected bytes and catches an outside pixel mutation', async () => {
  const fit = register(render(18, -18, 0.96, 1.03, 0, true));
  expect(fit.reRegistered).toBe(true);
  const result = compose(fit.pixels, fit);
  expect(result.measurements.outsideFeatherMaxDelta).toBe(0);
  expect(result.pixels.some((byte, i) => byte !== source[i] && mask[(i & ~3) + 3] !== 0)).toBe(true);
  expect(result.pixels.some((byte, i) => byte !== source[i] && (i % 4 === 3 || mask[(i & ~3) + 3] === 0))).toBe(false);

  const canonicalRegion = await createCanonicalApprovedRegion(mask, width, height);
  const verifyKeep = () => verifyDocumentStripsAgainstCanonicalRegion({
    canonicalRegion, rect: { x: 0, y: 0, width, height }, committedLayerRgba: result.pixels, form: 'replacement',
    readBeforeStrip: async strip => source.subarray(strip.y * width * 4, (strip.y + strip.height) * width * 4),
    stripRows: 32,
  });
  await expect(verifyKeep()).resolves.toMatchObject({ ok: true, outsideChangedPixels: 0, outsideMaxDelta: 0 });

  const outside = (88 * width + 222) * 4;
  result.pixels[outside] = result.pixels[outside]! ^ 1;
  const weights = inwardFeatherWeights(mask, width, height);
  expect(() => verifyCandidatePixelLock(source, result.pixels, weights)).toThrow(GeneralImagePixelLockViolationError);
  await expect(verifyKeep()).resolves.toMatchObject({ ok: false, outsideChangedPixels: 1, outsideMaxDelta: 1 });
  console.info('registered edit pixel lock', { reached: 4, triggered: 2, adversarialRejected: 2 });
});

it('refuses a plausible translation supported by texture on just one side', () => {
  const reference = new Uint8Array(source.length).fill(255);
  const candidate = reference.slice();
  for (let y = 99; y < 151; y++) for (let x = 273; x < 291; x++) {
    const value = Math.round(105 + 35 * Math.sin(y / 4) + 15 * Math.cos((x + y) / 3));
    reference.set([value, value + 10, value + 20], (y * width + x) * 4);
    candidate.set([value, value + 10, value + 20], ((y - 4) * width + x + 6) * 4);
  }
  const unconstrained = registerGeminiCarrierFrame({
    candidate, reference, mask, mapping: null,
    candidateWidth: width, candidateHeight: height, targetWidth: width, targetHeight: height,
  });
  expect(unconstrained).toMatchObject({ reRegistered: true, shiftX: 6, shiftY: -4 });
  const regional = register(candidate, reference);
  expect(regional.anchorCount).toBeGreaterThan(16);
  expect(regional.reRegistered).toBe(false);
  expect(regional.pixels).toEqual(candidate);
  console.info('one-sided registration evidence', { reached: 1, adversarialRejected: 1 });
});
