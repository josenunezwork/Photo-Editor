import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { GUIDED_PATCH_FILL, guidedPatchFill } from './guidedPatchFill';
import { proposeLayerCandidates, runLayerCompetition, runSource } from './index';

const calls = vi.hoisted(() => ({ fill: 0, accepted: 0, disabled: false, log: [] as string[] }));
vi.mock('./guidedPatchFill', async importOriginal => {
  const original = await importOriginal<typeof import('./guidedPatchFill')>();
  return {
    ...original,
    guidedPatchFill: (...args: Parameters<typeof original.guidedPatchFill>) => {
      // Native Keep reruns the fill (scale > 1); the identity log and counts cover the working-grid calls only.
      if ((args[4]?.scale ?? 1) > 1) return original.guidedPatchFill(...args);
      calls.fill++;
      if (calls.disabled) return { ok: false, declined: 'disabled by test' };
      const outcome = original.guidedPatchFill(...args);
      if (outcome.ok) calls.accepted++;
      calls.log.push(`${expect.getState().currentTestName ?? ''} | excluded=${excludedInWindow(...args)} | ${outcomeDigest(outcome)}`);
      return outcome;
    },
  };
});

/** Whether the fill's surround window holds an excluded or transparent non-hole pixel (mirrors its window rule). */
function excludedInWindow(...[frame, , roi, hole, options]: Parameters<typeof guidedPatchFill>): boolean {
  let left = roi.width, top = roi.height, right = -1, bottom = -1;
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue;
    const x = i % roi.width, y = Math.floor(i / roi.width);
    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  if (right < 0) return false;
  const pad = Math.min(64, Math.max(16, Math.round(0.75 * Math.max(right - left + 1, bottom - top + 1))));
  for (let fy = Math.max(0, roi.y + top - pad); fy < Math.min(frame.height, roi.y + bottom + 1 + pad); fy++) {
    for (let fx = Math.max(0, roi.x + left - pad); fx < Math.min(frame.width, roi.x + right + 1 + pad); fx++) {
      const rx = fx - roi.x, ry = fy - roi.y, f = fy * frame.width + fx;
      if (rx >= 0 && ry >= 0 && rx < roi.width && ry < roi.height && hole[ry * roi.width + rx]) continue;
      if (options?.excludedFrame?.[f] || frame.data[f * 4 + 3]! < 240) return true;
    }
  }
  return false;
}

function outcomeDigest(outcome: ReturnType<typeof guidedPatchFill>): string {
  if (!outcome.ok) return `declined: ${outcome.declined}`;
  return createHash('sha256').update(outcome.result.crop.data).digest('hex').slice(0, 16);
}

const width = 160, height = 120;

function noise(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return ((s >>> 16) & 0x7fff) / 0x7fff - 0.5;
  };
}

type Texture = (x: number, y: number, n: number) => readonly [number, number, number];

/** Synthetic surfaces: warped wood grain, corrugated cardboard, a fabric weave. Each also carries a slow shading ramp. */
const TEXTURES: Readonly<Record<string, Texture>> = Object.freeze({
  wood: (x, y, n) => {
    const v = 20 * Math.sin(y * 0.6 + 2.2 * Math.sin(x * 0.05)) + 6 * n + 0.15 * x;
    return [120 + v, 80 + v * 0.8, 48 + v * 0.5];
  },
  cardboard: (x, y, n) => {
    const v = 14 * Math.sin(x * 0.9) + 5 * Math.sin(y * 0.31 + x * 0.05) + 5 * n - 0.1 * y;
    return [182 + v, 146 + v * 0.9, 100 + v * 0.7];
  },
  fabric: (x, y, n) => {
    const v = 16 * Math.sin(x * 1.3) * Math.sin(y * 1.3) + 7 * Math.sign(Math.sin(x * 0.65 + y * 0.65)) + 5 * n;
    return [70 + v, 92 + v, 128 + v];
  },
});

function texturedFrame(texture: Texture, seed = 11): Raster {
  const data = new Uint8Array(width * height * 4);
  const rand = noise(seed);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rgb = texture(x, y, rand());
      for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(rgb[c]!)));
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { width, height, data };
}

function disc(cx: number, cy: number, r: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) alpha[y * width + x] = 255;
  }
  return alpha;
}

/** A dark plug planted over the truth. */
function plant(truth: Raster, alpha: Uint8Array): Raster {
  const data = truth.data.slice();
  for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([24, 22, 26], i * 4);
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

/** LaMa-like guide: the right shading with the grain smoothed away (blurred truth inside the hole). */
function lamaLikeGuide(truth: Raster, base: Raster, alpha: Uint8Array): Raster {
  const smooth = blurRgb(truth, 4);
  const data = base.data.slice();
  for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set(smooth.subarray(i * 4, i * 4 + 3), i * 4);
  return { width, height, data };
}

/** Harder guide: a membrane (Laplace) fill from the hole border, which knows nothing about the hidden pixels. */
function harmonicGuide(base: Raster, alpha: Uint8Array): Raster {
  const data = new Float32Array(base.data);
  for (let i = 0; i < alpha.length; i++) if (alpha[i]) for (let c = 0; c < 3; c++) data[i * 4 + c] = 128;
  for (let iter = 0; iter < 800; iter++) {
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (!alpha[i]) continue;
        for (let c = 0; c < 3; c++) {
          data[i * 4 + c] = (data[(i - 1) * 4 + c]! + data[(i + 1) * 4 + c]! + data[(i - width) * 4 + c]! + data[(i + width) * 4 + c]!) / 4;
        }
      }
    }
  }
  return { width, height, data: Uint8Array.from(data, v => Math.round(v)) };
}

/** Truth error over the hole: total MAE, plus low- and high-frequency MAE (sigma 4 split, as in plan5). */
function truthError(truth: Raster, result: Uint8Array, alpha: Uint8Array) {
  const resultRaster = { width, height, data: result };
  const truthLow = blurRgb(truth, 4), resultLow = blurRgb(resultRaster, 4);
  let total = 0, lo = 0, hi = 0, n = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    for (let c = 0; c < 3; c++) {
      const t = truth.data[i * 4 + c]!, r = result[i * 4 + c]!;
      const tl = truthLow[i * 4 + c]!, rl = resultLow[i * 4 + c]!;
      total += Math.abs(t - r);
      lo += Math.abs(tl - rl);
      hi += Math.abs((t - tl) - (r - rl));
      n++;
    }
  }
  return { total: total / n, lo: lo / n, hi: hi / n };
}

const roi = { x: 0, y: 0, width, height };
const asFrame = (crop: { data: Uint8Array }) => crop.data;

describe('guidedPatchFill', () => {
  it.each(Object.keys(TEXTURES))('restores %s grain over a smoothed guide, keeps its shading and writes only hole pixels', name => {
    const truth = texturedFrame(TEXTURES[name]!);
    const alpha = disc(80, 60, 14);
    const base = plant(truth, alpha);
    const guide = lamaLikeGuide(truth, base, alpha);
    const outcome = guidedPatchFill(base, guide, roi, alpha, { excludedFrame: alpha });
    if (!outcome.ok) throw new Error(outcome.declined);
    const { result } = outcome;
    const guideError = truthError(truth, guide.data, alpha);
    const fillError = truthError(truth, asFrame(result.crop), alpha);
    console.info(`[guidedPatchFill] ${name} guide total/lo/hi=${guideError.total.toFixed(2)}/${guideError.lo.toFixed(2)}/${guideError.hi.toFixed(2)}`
      + ` fill=${fillError.total.toFixed(2)}/${fillError.lo.toFixed(2)}/${fillError.hi.toFixed(2)}`
      + ` textureRatio ${result.guideTextureRatio.toFixed(2)}->${result.fillTextureRatio.toFixed(2)}`
      + ` drift=${result.shadingDrift.toFixed(2)} seam=${result.seamBlended} clamped=${result.clampedSourcePixels} gain=${result.grainGain.toFixed(2)}`);
    expect(result.guideTextureRatio).toBeLessThan(0.45);
    expect(result.fillTextureRatio).toBeGreaterThanOrEqual(0.75);
    expect(result.shadingDrift).toBeLessThan(2.5);
    expect(fillError.hi).toBeLessThan(guideError.hi);
    // Outside the hole the crop is the guide, byte for byte.
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i]) continue;
      for (let c = 0; c < 4; c++) expect(result.crop.data[i * 4 + c]).toBe(guide.data[i * 4 + c]);
    }
  });

  it('reports truth error against a membrane guide that never saw the hidden pixels', () => {
    for (const name of Object.keys(TEXTURES)) {
      const truth = texturedFrame(TEXTURES[name]!);
      const alpha = disc(80, 60, 14);
      const base = plant(truth, alpha);
      const guide = harmonicGuide(base, alpha);
      const outcome = guidedPatchFill(base, guide, roi, alpha, { excludedFrame: alpha });
      if (!outcome.ok) throw new Error(`${name}: ${outcome.declined}`);
      const guideError = truthError(truth, guide.data, alpha);
      const fillError = truthError(truth, asFrame(outcome.result.crop), alpha);
      console.info(`[guidedPatchFill] membrane ${name} guide total/lo/hi=${guideError.total.toFixed(2)}/${guideError.lo.toFixed(2)}/${guideError.hi.toFixed(2)}`
        + ` fill=${fillError.total.toFixed(2)}/${fillError.lo.toFixed(2)}/${fillError.hi.toFixed(2)}`);
      expect(outcome.result.fillTextureRatio).toBeGreaterThanOrEqual(GUIDED_PATCH_FILL.minFillTextureRatio);
    }
  });

  it('never copies an adjacent screw head or label edge into the fill', () => {
    const truth = texturedFrame(TEXTURES.wood!);
    // A bright screw head with a dark slot, two pixels right of the hole and not part of the mark.
    for (let y = 50; y <= 70; y++) {
      for (let x = 97; x <= 112; x++) truth.data.set(y === 60 ? [20, 20, 20] : [245, 245, 240], (y * width + x) * 4);
    }
    const alpha = disc(80, 60, 14);
    const base = plant(truth, alpha);
    const guide = lamaLikeGuide(truth, base, alpha);
    // Ungated, as the post-paid touch-up calls it, so only the clamp stands between the screw and the hole.
    const outcome = guidedPatchFill(base, guide, roi, alpha, { excludedFrame: alpha, ungated: true });
    if (!outcome.ok) throw new Error(outcome.declined);
    let bright = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue;
      const [r, g, b] = outcome.result.crop.data.subarray(i * 4, i * 4 + 3);
      // The guide's blur legitimately carries some screw shading; a copied screw patch is near white.
      if (r! > 225 && g! > 225 && b! > 220) bright++;
    }
    console.info(`[guidedPatchFill] screw clamp clamped=${outcome.result.clampedSourcePixels} brightHolePixels=${bright}`);
    expect(bright).toBe(0);
    expect(outcome.result.clampedSourcePixels).toBeGreaterThan(0);
    // Gated, the same scene still yields a candidate.
    expect(guidedPatchFill(base, guide, roi, alpha, { excludedFrame: alpha }).ok).toBe(true);
  });

  it('declines on a plain surround and on a guide that already keeps the grain', () => {
    const plain = texturedFrame(() => [200, 200, 200]);
    const alpha = disc(80, 60, 14);
    const base = plant(plain, alpha);
    const plainOutcome = guidedPatchFill(base, lamaLikeGuide(plain, base, alpha), roi, alpha, { excludedFrame: alpha });
    expect(plainOutcome).toEqual({ ok: false, declined: 'The surround is plain; the guide needs no grain.' });
    const wood = texturedFrame(TEXTURES.wood!);
    const woodBase = plant(wood, alpha);
    const kept = guidedPatchFill(woodBase, wood, roi, alpha, { excludedFrame: alpha });
    expect(kept).toEqual({ ok: false, declined: 'The guide already keeps the surround grain.' });
  });
});

/** A LaMa stand-in that returns the smoothed truth (right shading, no grain) inside whatever alpha it is asked to fill. */
function lamaRunSource(truth: Raster): RunSourceFn {
  const smooth = blurRgb(truth, 4);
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

function competeOn(truth: Raster, alpha: Uint8Array, options: { protect?: Uint8Array } = {}) {
  const base = plant(truth, alpha);
  const layer = { id: 'plug', kind: 'patch', where: { part: 'plug' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
  const matte = { roi, alpha, band: computeRing(alpha, width, height, 6), reliable: true };
  return {
    base,
    run: runLayerCompetition({
      layer, intent: 'Remove the plug.', baseRaster: base, matte,
      proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: true, markRemovalAvailable: false }),
      runSource: lamaRunSource(truth), writeLimit: () => alpha, sharePreviews: false,
      ...(options.protect ? { personMask: options.protect } : {}),
    }),
  };
}

describe('guided-patch competition candidate', () => {
  it.each(Object.keys(TEXTURES))('competes beside LaMa on %s and lowers the winner truth error', async name => {
    calls.fill = 0;
    calls.accepted = 0;
    const truth = texturedFrame(TEXTURES[name]!);
    const alpha = disc(80, 60, 14);
    const { base, run } = competeOn(truth, alpha);
    const result = (await run)!;
    expect(calls.accepted).toBe(1);
    const guided = result.candidates.find(candidate => candidate.proposal.id === 'plug:guided-patch');
    const lama = result.candidates.find(candidate => candidate.proposal.id !== 'plug:guided-patch'
      && candidate.proposal.sourceKind === 'inpaint:lama');
    expect(guided?.score.passedHardChecks).toBe(true);
    expect(lama).toBeDefined();
    const guidedError = truthError(truth, guided!.raster.data, alpha);
    const lamaError = truthError(truth, lama!.raster.data, alpha);
    const winnerError = truthError(truth, result.winner.raster.data, alpha);
    console.info(`[compete.guidedPatch] ${name} winner=${result.winner.proposal.id} truth total/hi winner=${winnerError.total.toFixed(2)}/${winnerError.hi.toFixed(2)}`
      + ` guided=${guidedError.total.toFixed(2)}/${guidedError.hi.toFixed(2)} lama=${lamaError.total.toFixed(2)}/${lamaError.hi.toFixed(2)}`
      + ` candidates=${result.candidates.map(candidate => candidate.proposal.id).join(',')}`);
    expect(guidedError.total).toBeLessThan(lamaError.total);
    expect(guidedError.hi).toBeLessThan(lamaError.hi);
    expect(result.winner.proposal.id).toBe('plug:guided-patch');
    // Pixels outside the mark are never written.
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i]) continue;
      for (let c = 0; c < 4; c++) expect(result.winner.raster.data[i * 4 + c]).toBe(base.data[i * 4 + c]);
    }
  });

  it('adds nothing over a plain surround, so the competition is unchanged there', async () => {
    const plain = texturedFrame((x, y, n) => [200 + 0.05 * x + n, 198 + n, 196 - 0.05 * y + n]);
    const alpha = disc(80, 60, 14);
    calls.fill = 0;
    calls.accepted = 0;
    const result = (await competeOn(plain, alpha).run)!;
    expect(calls.fill).toBe(1);
    expect(calls.accepted).toBe(0);
    calls.disabled = true;
    const without = (await competeOn(plain, alpha).run)!;
    calls.disabled = false;
    expect(result.candidates.map(candidate => candidate.proposal.id)).toEqual(without.candidates.map(candidate => candidate.proposal.id));
    expect(Buffer.from(result.winner.raster.data).equals(Buffer.from(without.winner.raster.data))).toBe(true);
  });

  it('never copies a person touching the mark and keeps native Keep inside the mark', async () => {
    const truth = texturedFrame(TEXTURES.wood!);
    const alpha = disc(80, 60, 14);
    const person = new Uint8Array(width * height);
    // A magenta person touching the plug's right edge.
    for (let y = 40; y <= 80; y++) {
      for (let x = 95; x <= 120; x++) {
        if (alpha[y * width + x]) continue;
        person[y * width + x] = 255;
        truth.data.set([255, 0, 255], (y * width + x) * 4);
      }
    }
    calls.accepted = 0;
    const result = (await competeOn(truth, alpha, { protect: person }).run)!;
    const guided = result.candidates.find(candidate => candidate.proposal.id === 'plug:guided-patch');
    expect(calls.accepted).toBe(1);
    expect(guided).toBeDefined();
    let magenta = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue;
      const [r, g, b] = guided!.raster.data.subarray(i * 4, i * 4 + 3);
      if (r! > 200 && g! < 60 && b! > 200) magenta++;
    }
    expect(magenta).toBe(0);
    const personError = truthError(truth, guided!.raster.data, alpha);
    console.info(`[compete.guidedPatch] person neighbour guided truth total/lo/hi=${personError.total.toFixed(2)}/${personError.lo.toFixed(2)}/${personError.hi.toFixed(2)}`);
    const native = { width: width * 2, height: height * 2, data: new Uint8Array(width * height * 16) };
    const base = plant(truth, alpha);
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const s = ((y >> 1) * width + (x >> 1)) * 4;
        native.data.set(base.data.subarray(s, s + 4), (y * native.width + x) * 4);
      }
    }
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: base, roi, patch: guided!.crop, mask: guided!.alpha, detail: 'none', featherPx: 0, nativeReplay: guided!.nativeReplay,
    });
    let written = 0;
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const o = (y * native.width + x) * 4;
        if (![0, 1, 2, 3].some(c => kept.data[o + c] !== native.data[o + c])) continue;
        written++;
        expect(alpha[(y >> 1) * width + (x >> 1)]).toBe(255);
      }
    }
    expect(written).toBeGreaterThan(0);
  });
});

describe('guidedPatchFill byte identity', () => {
  it('reproduces main on every fixture call above whose window holds no excluded pixel', () => {
    console.info(`[guidedPatchFill.identity]\n${calls.log.join('\n')}`);
    expect(calls.log).toEqual(MAIN_FIXTURE_DIGESTS);
  });
});

/** Every guidedPatchFill call made above, measured on main (8b14e4dd7). Only a call whose window holds an excluded pixel may move. */
const MAIN_FIXTURE_DIGESTS: readonly string[] = [
  'guidedPatchFill > restores wood grain over a smoothed guide, keeps its shading and writes only hole pixels | excluded=false | 339951f459a26b92',
  'guidedPatchFill > restores cardboard grain over a smoothed guide, keeps its shading and writes only hole pixels | excluded=false | e0fed0641609c927',
  'guidedPatchFill > restores fabric grain over a smoothed guide, keeps its shading and writes only hole pixels | excluded=false | e02c0e1eeb937543',
  'guidedPatchFill > reports truth error against a membrane guide that never saw the hidden pixels | excluded=false | 04d762f01a8d4834',
  'guidedPatchFill > reports truth error against a membrane guide that never saw the hidden pixels | excluded=false | ad82fcd56f6ad94b',
  'guidedPatchFill > reports truth error against a membrane guide that never saw the hidden pixels | excluded=false | 91291668df985ed4',
  'guidedPatchFill > never copies an adjacent screw head or label edge into the fill | excluded=false | e1b4115ae15e43ad',
  'guidedPatchFill > never copies an adjacent screw head or label edge into the fill | excluded=false | e1b4115ae15e43ad',
  'guidedPatchFill > declines on a plain surround and on a guide that already keeps the grain | excluded=false | declined: The surround is plain; the guide needs no grain.',
  'guidedPatchFill > declines on a plain surround and on a guide that already keeps the grain | excluded=false | declined: The guide already keeps the surround grain.',
  'guided-patch competition candidate > competes beside LaMa on wood and lowers the winner truth error | excluded=false | 339951f459a26b92',
  'guided-patch competition candidate > competes beside LaMa on cardboard and lowers the winner truth error | excluded=false | e0fed0641609c927',
  'guided-patch competition candidate > competes beside LaMa on fabric and lowers the winner truth error | excluded=false | e02c0e1eeb937543',
  'guided-patch competition candidate > adds nothing over a plain surround, so the competition is unchanged there | excluded=false | declined: The surround is plain; the guide needs no grain.',
  'guided-patch competition candidate > never copies a person touching the mark and keeps native Keep inside the mark | excluded=true | ac6a7c1533a4862a', // main ddec4b2e47ebd21b; truth total/lo/hi 10.72/3.71/8.68 -> 9.28/2.40/7.85
];
