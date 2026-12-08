import { describe, expect, it, vi } from 'vitest';
import type { GuidedPatchKeepOutcome, PixelRect, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch, type GeneralImageMaskedPatchStep } from '@/lib/automation/generalImage/operationPlanRunner';
import type { guidedPatchFill } from './guidedPatchFill';
import { proposeLayerCandidates, runLayerCompetition, runSource } from './index';

/** Every guidedPatchFill outcome, by grid: the preview's compete call and the native Keep replay. */
const outcomes = vi.hoisted(() => [] as { scale: number; declined: string | null }[]);
vi.mock('./guidedPatchFill', async importOriginal => {
  const original = await importOriginal<typeof import('./guidedPatchFill')>();
  return {
    ...original,
    guidedPatchFill: (...args: Parameters<typeof guidedPatchFill>) => {
      const outcome = original.guidedPatchFill(...args);
      outcomes.push({ scale: args[4]?.scale ?? 1, declined: outcome.ok ? null : outcome.declined });
      return outcome;
    },
  };
});

const width = 160, height = 120;
const roi: PixelRect = { x: 0, y: 0, width, height };
const SEALED = 'A protected part runs along a whole side of the hole; grain without a phase anchor there would err more than the guide.';
/** 28x28 hole at (68, 46): the preview window is its box plus a 21 px collar, rows 25-94 and columns 47-116. */
const HOLE = { x0: 68, y0: 46, size: 28 };
const WINDOW_TOP = HOLE.y0 - 21;

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return ((s >>> 16) & 0x7fff) / 0x7fff - 0.5;
  };
}

function wood(): Raster {
  const rand = lcg(11);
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

/**
 * A dark plug over wood with a protected strap along the hole's right side, from `strapTop` to the bottom of the frame.
 * At `strapTop = WINDOW_TOP + 1` the strap stops one working pixel short of the preview window's top edge.
 */
function scene(strapTop: number) {
  const truth = wood();
  const hole = new Uint8Array(width * height);
  const strap = new Uint8Array(width * height);
  for (let y = HOLE.y0; y < HOLE.y0 + HOLE.size; y++) for (let x = HOLE.x0; x < HOLE.x0 + HOLE.size; x++) hole[y * width + x] = 255;
  for (let y = strapTop; y < height; y++) {
    for (let x = HOLE.x0 + HOLE.size; x < HOLE.x0 + HOLE.size + 18; x++) {
      strap[y * width + x] = 255;
      truth.data.set([15, 15, 15], (y * width + x) * 4);
    }
  }
  const base = { width, height, data: truth.data.slice() };
  for (let i = 0; i < hole.length; i++) if (hole[i]) base.data.set([40, 36, 42], i * 4);
  return { truth, base, hole, strap };
}

/** A LaMa stand-in: the hole's surround mean, grain gone. */
const lama: RunSourceFn = (source, crop, alpha, band, stage, signal) => {
  if (!('inpaint' in source) || source.inpaint !== 'lama') return runSource(source, crop, alpha, band, stage, signal);
  const data = crop.data.slice();
  for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([150, 143, 133, 255], i * 4);
  return { ...crop, data };
};

/** Nearest-neighbour upsample to `w` x `h`: the native photo the preview was taken from. */
function upsample<T extends Uint8Array>(plane: T, channels: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * channels);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / w));
      out.set(plane.subarray((sy * width + sx) * channels, (sy * width + sx + 1) * channels), (y * w + x) * channels);
    }
  }
  return out;
}

async function previewThenKeep(strapTop: number, scale: number) {
  const { base, hole, strap } = scene(strapTop);
  const reports: GuidedPatchKeepOutcome[] = [];
  outcomes.length = 0;
  const layer = { id: 'plug', kind: 'patch', where: { part: 'plug' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
  const result = (await runLayerCompetition({
    layer, intent: 'Remove the plug.', baseRaster: base, matte: { roi, alpha: hole, band: computeRing(hole, width, height, 6), reliable: true },
    proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: true, markRemovalAvailable: false }),
    runSource: lama, writeLimit: () => hole, sharePreviews: false, personMask: strap,
    guidedPatchKeep: outcome => reports.push(outcome),
  }))!;
  const preview = outcomes.filter(o => o.scale === 1).map(o => o.declined);
  const winner = result.winner;
  const nw = Math.round(width * scale), nh = Math.round(height * scale);
  const native = { width: nw, height: nh, data: upsample(base.data, 4, nw, nh) };
  const nativeStrap = upsample(strap, 1, nw, nh);
  const slice = (rect: PixelRect) => {
    const out = new Uint8Array(rect.width * rect.height);
    for (let i = 0; i < out.length; i++) out[i] = nativeStrap[(rect.y + Math.floor(i / rect.width)) * nw + rect.x + i % rect.width]!;
    return out;
  };
  const step: GeneralImageMaskedPatchStep = {
    sourceSize: { width, height }, roi, patch: winner.crop, mask: winner.alpha, featherPx: 0, detail: 'none',
    ...(winner.nativeReplay ? { nativeReplay: winner.nativeReplay } : {}),
    nativeWriteLimit: rect => slice(rect).map(v => (v ? 0 : 255)),
    nativeProtection: slice,
  };
  outcomes.length = 0;
  applyRetainedMaskedPatch(native, step);
  const keep = outcomes.filter(o => o.scale > 1).map(o => o.declined);
  return { winner: winner.proposal.id, preview, keep, reports: reports.map(r => ({ healed: r.healed, reason: r.reason ?? null })) };
}

/**
 * et6-audit7 Rank 6 item 2, measurement only (operationPlanRunner.ts is not this lane's). The native replay grows
 * protected pixels by half a working pixel (`projectNativeSourceExclusion`) and reruns the fill ungated, so the report
 * predicted a preview that was not sealed could become sealed at Keep and silently keep the upsampled preview.
 */
describe('guided patch: sealed at preview versus at native Keep', () => {
  it('declines sealed at both grids when the strap spans the preview window', async () => {
    const run = await previewThenKeep(0, 2.6);
    console.info(`[guidedPatch.keepSealed] spans window x2.6 ${JSON.stringify(run)}`);
    expect(run.preview).toEqual([SEALED]);
    expect(run.winner).not.toBe('plug:guided-patch');
  });

  /*
   * Measured on main (7cd5ee3c1), strap one working pixel short of the window top, Keep x1.1 to x4.0 in 0.1 steps: the
   * Keep replay healed at every scale except x1.1 and x2.1, where it declined sealed (at x2.6 the native window starts
   * one native row above the grown strap: rows 3..184, first excluded row 4). So the brief's x2.6 scene is not sealed
   * at Keep, but the effect is real and depends on rounding: the preview admits, wins, and the Keep keeps the upsampled
   * preview with nothing but the unwired `guidedPatchKeep` report to say so.
   */
  it.each([
    [2.6, 1, null], [2, 1, null], [4, 1, null], [2.6, 2, null], [2.1, 1, SEALED], [1.1, 1, SEALED],
  ] as const)('at Keep x%s with the strap %i working pixel(s) short of the window top, the native fill declines: %s',
    async (scale, gap, declined) => {
      const run = await previewThenKeep(WINDOW_TOP + gap, scale);
      console.info(`[guidedPatch.keepSealed] x${scale} gap ${gap} ${JSON.stringify(run)}`);
      expect(run.preview).toEqual([null]);
      expect(run.winner).toBe('plug:guided-patch');
      expect(run.keep).toEqual([declined]);
      expect(run.reports).toEqual([{ healed: declined === null, reason: declined }]);
    });
});
