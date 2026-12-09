import { describe, expect, it } from 'vitest';
import type { Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { GUIDED_PATCH_FILL, guidedPatchFill } from './guidedPatchFill';
import { proposeLayerCandidates, runLayerCompetition, runSource } from './index';

const width = 160, height = 120;
const roi = { x: 0, y: 0, width, height };

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return ((s >>> 16) & 0x7fff) / 0x7fff - 0.5;
  };
}

/** Grained wood around RGB 160 with a slow shading ramp. */
function wood(seed = 11): Raster {
  const rand = lcg(seed);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = 20 * Math.sin(y * 0.6 + 2.2 * Math.sin(x * 0.05)) + 6 * rand() + 0.12 * x - 8;
      const rgb = [166 + v, 158 + 0.9 * v, 146 + 0.7 * v];
      for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(rgb[c]!)));
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { width, height, data };
}

function blurRgb(raster: Raster, sigma: number): Uint8Array {
  const radius = Math.ceil(3 * sigma);
  const k = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const tmp = new Float32Array(width * height * 3);
  const out = new Uint8Array(raster.data);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let j = -radius; j <= radius; j++) acc += k[j + radius]! * raster.data[(y * width + Math.min(width - 1, Math.max(0, x + j))) * 4 + c]!;
        tmp[(y * width + x) * 3 + c] = acc / sum;
      }
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let j = -radius; j <= radius; j++) acc += k[j + radius]! * tmp[(Math.min(height - 1, Math.max(0, y + j)) * width + x) * 3 + c]!;
        out[(y * width + x) * 4 + c] = Math.round(acc / sum);
      }
    }
  }
  return out;
}

/** A 28x28 hole whose right edge touches a protected strap (x >= 96) of the given colour. */
const HOLE = { x0: 68, y0: 46, size: 28 };
const STRAP_X = HOLE.x0 + HOLE.size;
/** Strap rows: the full frame height (it seals the hole's right side across the whole window) or 12 of the 28 rows. */
const FULL = [0, height] as const;
const SHORT = [54, 66] as const;

interface StrapOptions {
  readonly rows?: readonly [number, number];
  /** Guide shading error in sRGB levels (a LaMa draft a few levels off). */
  readonly offset?: number;
}

function strapScene(strapRgb: readonly [number, number, number], { rows = FULL, offset = 0 }: StrapOptions = {}) {
  const truth = wood();
  const woodLow = blurRgb(truth, 4);
  const strap = new Uint8Array(width * height);
  for (let y = rows[0]; y < rows[1]; y++) {
    for (let x = STRAP_X; x < STRAP_X + 18; x++) {
      strap[y * width + x] = 1;
      truth.data.set(strapRgb, (y * width + x) * 4);
    }
  }
  const hole = new Uint8Array(width * height);
  for (let y = HOLE.y0; y < HOLE.y0 + HOLE.size; y++) for (let x = HOLE.x0; x < HOLE.x0 + HOLE.size; x++) hole[y * width + x] = 255;
  // The mark: a dark plug over the wood. The guide is a LaMa stand-in that respected the protection: the smoothed wood
  // truth (never the strap), optionally a few levels off, with its grain gone.
  const base = { width, height, data: truth.data.slice() };
  const guide = { width, height, data: truth.data.slice() };
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue;
    base.data.set([40, 36, 42], i * 4);
    guide.data.set([0, 1, 2].map(c => Math.max(0, Math.min(255, woodLow[i * 4 + c]! + offset))), i * 4);
  }
  const excludedFrame = new Uint8Array(width * height);
  for (let i = 0; i < hole.length; i++) excludedFrame[i] = hole[i] || strap[i] ? 1 : 0;
  return { truth, woodLow, base, guide, hole, strap, excludedFrame };
}

/** Truth MAE over the hole: total, high frequency (sigma 4 split) and the 6 px border strip. */
function errors(truth: Raster, result: Uint8Array, hole: Uint8Array) {
  const truthLow = blurRgb(truth, 4), resultLow = blurRgb({ width, height, data: result }, 4);
  const acc = { total: 0, hi: 0, border: 0, n: 0, nBorder: 0 };
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    const border = x < HOLE.x0 + 6 || y < HOLE.y0 + 6 || y >= HOLE.y0 + HOLE.size - 6 || x >= STRAP_X - 6;
    for (let c = 0; c < 3; c++) {
      const t = truth.data[i * 4 + c]!, r = result[i * 4 + c]!;
      const e = Math.abs(t - r);
      acc.total += e;
      acc.hi += Math.abs((t - truthLow[i * 4 + c]!) - (r - resultLow[i * 4 + c]!));
      acc.n++;
      if (border) { acc.border += e; acc.nBorder++; }
    }
  }
  return { total: acc.total / acc.n, hi: acc.hi / acc.n, border: acc.border / acc.nBorder };
}

const fmt = (e: ReturnType<typeof errors>) => `total=${e.total.toFixed(2)} hi=${e.hi.toFixed(2)} border6=${e.border.toFixed(2)}`;

/** Pixels of the crop that differ from the guide outside the hole (the strap included). */
function writesOutsideHole(crop: Uint8Array, guide: Uint8Array, hole: Uint8Array): number {
  let writes = 0;
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i] && [0, 1, 2, 3].some(c => crop[i * 4 + c] !== guide[i * 4 + c])) writes++;
  }
  return writes;
}

const SEALED = 'A protected part runs along a whole side of the hole; grain without a phase anchor there would err more than the guide.';
const NEIGHBOURS = [['dark', [15, 15, 15]], ['bright', [245, 245, 245]]] as const;
const RGB = Object.fromEntries(NEIGHBOURS) as Record<'dark' | 'bright', readonly [number, number, number]>;

/**
 * A strap that runs past the hole along its whole right side. Main (663b53901) declined the gated call for a false
 * reason ('The guide already keeps the surround grain.': the unmasked blur read the strap edge as grain) and admitted the
 * ungated one. With the gates masked the fill would be admitted, yet it errs more than the smooth guide: truth
 * total/hi/border6 14.43/13.26/12.38 against the guide's 10.61/9.86/10.66 (7 levels dark: 14.14/12.93/12.06 against
 * 11.99/10.09/12.61). Across 16 sealed-side variants (four textures, box and disc holes, right and top straps) the fill
 * was worse on 8, so the decline stays, with a reason that says why.
 */
describe('guidedPatchFill beside a strap that seals a whole side', () => {
  it.each(NEIGHBOURS.flatMap(([name]) => [[name, 'gated', 0], [name, 'ungated', -7]] as const))(
    'declines beside a %s strap (%s, guide offset %i) because the fill would err more', (name, mode, offset) => {
      const { base, guide, hole, excludedFrame } = strapScene(RGB[name], { offset });
      const outcome = guidedPatchFill(base, guide, roi, hole, { excludedFrame, ...(mode === 'ungated' ? { ungated: true } : {}) });
      expect(outcome).toEqual({ ok: false, declined: SEALED });
    });
});

const fills = new Map<string, Uint8Array>();

/**
 * A strap touching 12 of the hole's 28 right-side rows. Main declined the gated dark-strap call ('The guide already
 * keeps the surround grain.') and the ungated calls whose guide is 7 levels bright or 14 dark ('The fill moved the guide
 * shading.': it compared the ring-aligned fill with the unaligned guide). Each admission below beats the guide on truth.
 */
describe('guidedPatchFill beside a short protected strap', () => {
  it.each(NEIGHBOURS)('admits the gated fill beside a %s strap and beats the smooth guide', (name, rgb) => {
    const { truth, base, guide, hole, strap, excludedFrame } = strapScene(rgb, { rows: SHORT });
    const outcome = guidedPatchFill(base, guide, roi, hole, { excludedFrame });
    if (!outcome.ok) throw new Error(outcome.declined);
    const { result } = outcome;
    const fill = errors(truth, result.crop.data, hole), guideError = errors(truth, guide.data, hole);
    console.info(`[guidedPatchFill.gates] short ${name} gated guide ${fmt(guideError)} | fill ${fmt(fill)}`
      + ` | surroundGrain=${result.surroundGrain.toFixed(2)} texture ${result.guideTextureRatio.toFixed(2)}->${result.fillTextureRatio.toFixed(2)}`
      + ` drift=${result.shadingDrift.toFixed(2)} shift=${result.alignmentShift.toFixed(2)}`);
    expect(result.contextMasked).toBe(true);
    expect(result.seamAligned).toBe(true);
    expect(result.guideTextureRatio).toBeLessThan(GUIDED_PATCH_FILL.maxGuideTextureRatio);
    expect(fill.total).toBeLessThan(guideError.total);
    expect(fill.hi).toBeLessThan(guideError.hi);
    expect(fill.border).toBeLessThan(guideError.border);
    // Zero writes on the protected strap and outside the hole: the crop is the guide there, byte for byte.
    expect(writesOutsideHole(result.crop.data, guide.data, hole)).toBe(0);
    expect(strap.some((s, i) => s && hole[i])).toBe(false);
    fills.set(name, result.crop.data);
  });

  it('measures and fills the same whatever the protected neighbour colour', () => {
    // Runs after both scenes: the strap no longer shapes the gates, the shading, the search context or the seam.
    expect(fills.size).toBe(2);
    expect(Buffer.from(fills.get('dark')!).equals(Buffer.from(fills.get('bright')!))).toBe(false);
    const { hole } = strapScene([15, 15, 15], { rows: SHORT });
    let differ = 0;
    for (let i = 0; i < hole.length; i++) {
      if (hole[i] && [0, 1, 2].some(c => fills.get('dark')![i * 4 + c] !== fills.get('bright')![i * 4 + c])) differ++;
    }
    expect(differ).toBe(0);
  });

  it.each(NEIGHBOURS.flatMap(([name]) => [[name, 7], [name, -14]] as const))(
    'measures the drift net of the ring alignment beside a %s strap (guide offset %i, ungated)', (name, offset) => {
      const { truth, base, guide, hole, excludedFrame } = strapScene(RGB[name], { rows: SHORT, offset });
      const outcome = guidedPatchFill(base, guide, roi, hole, { excludedFrame, ungated: true });
      if (!outcome.ok) throw new Error(outcome.declined);
      const { result } = outcome;
      const fill = errors(truth, result.crop.data, hole), guideError = errors(truth, guide.data, hole);
      console.info(`[guidedPatchFill.gates] short ${name} ungated offset ${offset} guide ${fmt(guideError)} | fill ${fmt(fill)}`
        + ` | drift=${result.shadingDrift.toFixed(2)} shift=${result.alignmentShift.toFixed(2)}`);
      expect(result.seamAligned).toBe(true);
      expect(result.alignmentShift).toBeGreaterThan(1);
      expect(result.alignmentShift).toBeLessThanOrEqual(GUIDED_PATCH_FILL.maxAlignmentShift);
      expect(result.shadingDrift).toBeLessThanOrEqual(GUIDED_PATCH_FILL.maxShadingDrift);
      expect(fill.total).toBeLessThan(guideError.total);
      expect(fill.hi).toBeLessThan(guideError.hi);
      expect(fill.border).toBeLessThan(guideError.border);
      expect(writesOutsideHole(result.crop.data, guide.data, hole)).toBe(0);
    });

  it('bounds the ring alignment: a guide 30 levels off is declined, not shifted', () => {
    const { base, guide, hole, excludedFrame } = strapScene([15, 15, 15], { rows: SHORT, offset: 30 });
    const outcome = guidedPatchFill(base, guide, roi, hole, { excludedFrame, ungated: true });
    expect(outcome).toEqual({ ok: false, declined: 'The guide shading is too far from the unprotected ring to align.' });
  });
});

/** A LaMa stand-in that returns `smooth` (the wood's shading without its grain or the strap) inside its alpha. */
function lamaRunSource(smooth: Uint8Array): RunSourceFn {
  return (source, crop, alpha, band, stage, signal) => {
    if (!('inpaint' in source) || source.inpaint !== 'lama') return runSource(source, crop, alpha, band, stage, signal);
    const data = crop.data.slice();
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue;
      const f = ((crop.roi.y + Math.floor(i / crop.width)) * width + crop.roi.x + i % crop.width) * 4;
      data.set(smooth.subarray(f, f + 3), i * 4);
      data[i * 4 + 3] = 255;
    }
    return { ...crop, data };
  };
}

describe('guided-patch candidate beside a short protected strap', () => {
  it('exists on the default compete route and writes nothing on the strap', async () => {
    const { truth, woodLow, base, hole, strap } = strapScene([15, 15, 15], { rows: SHORT });
    const layer = { id: 'plug', kind: 'patch', where: { part: 'plug' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
    const matte = { roi, alpha: hole, band: computeRing(hole, width, height, 6), reliable: true };
    const result = (await runLayerCompetition({
      layer, intent: 'Remove the plug.', baseRaster: base, matte,
      proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: true, markRemovalAvailable: false }),
      runSource: lamaRunSource(woodLow), writeLimit: () => hole, sharePreviews: false,
      personMask: Uint8Array.from(strap, s => (s ? 255 : 0)),
    }))!;
    const guided = result.candidates.find(candidate => candidate.proposal.id === 'plug:guided-patch');
    const lama = result.candidates.find(candidate => candidate.proposal.id !== 'plug:guided-patch'
      && candidate.proposal.sourceKind === 'inpaint:lama');
    console.info(`[compete.guidedPatch.gates] candidates=${result.candidates.map(candidate => candidate.proposal.id).join(',')}`
      + ` winner=${result.winner.proposal.id}`
      + (guided && lama ? ` guided ${fmt(errors(truth, guided.raster.data, hole))} | lama ${fmt(errors(truth, lama.raster.data, hole))}` : ''));
    // Main (663b53901) declines this gated call ('The guide already keeps the surround grain.'): no candidate.
    expect(guided?.score.passedHardChecks).toBe(true);
    expect(lama).toBeDefined();
    expect(errors(truth, guided!.raster.data, hole).total).toBeLessThan(errors(truth, lama!.raster.data, hole).total);
    for (let i = 0; i < hole.length; i++) {
      if (hole[i]) continue;
      for (let c = 0; c < 4; c++) expect(guided!.raster.data[i * 4 + c]).toBe(base.data[i * 4 + c]);
    }
  });
});
