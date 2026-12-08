import { describe, expect, it, vi } from 'vitest';
import type { CandidateRankerFn, Raster, ResolvedMatte, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import {
  buildRemovalSurroundModel, compareRemovalDrafts, measureRemovalDraftSignals, type RemovalDraftSignalVector,
} from './removalDraftSignals';
import { proposeLayerCandidates, runLayerCompetition, runSourceWithContext, SourceUnavailableError } from './index';

/** The plug is the last rows of the 70-row mark. */
const PLUG_START = 58;
const hash = (x: number, y: number) => {
  let h = (x * 374_761_393 + y * 668_265_263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1_274_126_177);
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_295;
};

/** Wood grain with fine noise, and a tan cable ending in a white plug that can run off the top edge of the frame. */
function texturedCableScene(width = 160, height = 120, markTop = 0) {
  const truth = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const grain = 26 * Math.sin(x * 0.42 + 3 * Math.sin(y * 0.06)) + 12 * (hash(x, y) - 0.5);
      const i = (y * width + x) * 4;
      truth.set([Math.round(120 + grain), Math.round(74 + grain * 0.7), Math.round(44 + grain * 0.4), 255], i);
    }
  }
  const marked = truth.slice();
  const alpha = new Uint8Array(width * height);
  for (let y = markTop; y < markTop + 70; y++) {
    for (let x = 62; x < 84; x++) {
      alpha[y * width + x] = 255;
      marked.set(y >= markTop + PLUG_START ? [250, 250, 245] : [190, 130, 85], (y * width + x) * 4);
    }
  }
  const matte: ResolvedMatte = {
    roi: { x: 0, y: 0, width, height }, alpha, band: computeRing(alpha, width, height, 4), reliable: true,
  };
  return { truth: { width, height, data: truth }, marked: { width, height, data: marked }, matte };
}

/**
 * The textured continuation restores the grain but leaves a translucent ghost of the bright plug, the way a live LaMa
 * draft leaves part of a white charging plug behind. `keep` is the share of the plug's contrast left.
 */
function ghostedContinuation(scene: ReturnType<typeof texturedCableScene>, keep = 0.3, markTop = 0): Raster {
  const { truth, marked, matte } = scene;
  const data = marked.data.slice();
  for (let i = 0; i < matte.alpha.length; i++) {
    if (!matte.alpha[i]) continue;
    const kept = Math.floor(i / marked.width) >= markTop + PLUG_START ? keep : 0;
    for (let c = 0; c < 3; c++) {
      data[i * 4 + c] = Math.round(truth.data[i * 4 + c]! * (1 - kept) + marked.data[i * 4 + c]! * kept);
    }
  }
  return { ...marked, data };
}

function flatFill({ marked, matte }: ReturnType<typeof texturedCableScene>): Raster {
  const sum = [0, 0, 0];
  let n = 0;
  matte.band.forEach((value, i) => {
    if (value < 128 || matte.alpha[i]) return;
    for (let c = 0; c < 3; c++) sum[c] += marked.data[i * 4 + c]!;
    n++;
  });
  const data = marked.data.slice();
  matte.alpha.forEach((value, i) => {
    if (value) data.set(sum.map(v => Math.round(v / n)), i * 4);
  });
  return { ...marked, data };
}

function signals(scene: ReturnType<typeof texturedCableScene>, draft: Raster): RemovalDraftSignalVector {
  return measureRemovalDraftSignals(scene.marked, draft, scene.matte, buildRemovalSurroundModel(scene.marked, scene.matte), 1);
}

describe('compareRemovalDrafts', () => {
  it('measures surround texture when the mark runs off the top of the frame', () => {
    for (const markTop of [0, 20]) {
      const scene = texturedCableScene(160, 120, markTop);
      const vector = signals(scene, ghostedContinuation(scene, 0.3, markTop));
      expect(Number.isFinite(vector.texture)).toBe(true);
      expect(Number.isFinite(vector.penalty)).toBe(true);
    }
  });

  it.each([0, 20])('decides a flat fill against a textured continuation on wood grain at $0 (mark top %i)', markTop => {
    const scene = texturedCableScene(160, 120, markTop);
    const textured = signals(scene, ghostedContinuation(scene, 0.3, markTop));
    const flat = signals(scene, flatFill(scene));
    // The live shape: the continuation keeps some residue (a ghost) that the flat fill does not.
    expect(textured.residue - flat.residue).toBeGreaterThan(0.1);
    expect(textured.residue).toBeLessThan(0.25);
    expect(flat.smear).toBeGreaterThanOrEqual(1);
    expect(compareRemovalDrafts(textured, flat)).toEqual({ challengerWins: false, decidedBy: 'collapse' });
    expect(compareRemovalDrafts(flat, textured)).toEqual({ challengerWins: true, decidedBy: 'collapse' });
  });

  it('keeps the mark-keeping draft losing on residue before texture collapse is weighed', () => {
    const scene = texturedCableScene();
    const keeps = signals(scene, ghostedContinuation(scene, 1));
    const flat = signals(scene, flatFill(scene));
    expect(compareRemovalDrafts(keeps, flat)).toEqual({ challengerWins: true, decidedBy: 'residue' });
  });

  it('does not call a flat fill collapsed on a flat surround', () => {
    const width = 120, height = 96;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set([142, 118, 96, 255], i * 4);
    const scene = texturedCableScene(width, height, 10);
    const flatScene = { ...scene, truth: { width, height, data }, marked: { width, height, data: data.slice() } };
    scene.matte.alpha.forEach((value, i) => { if (value) flatScene.marked.data.set([236, 234, 228], i * 4); });
    const fill = signals(flatScene, flatFill(flatScene));
    expect(fill.smear).toBeLessThan(1);
    const noisy = flatScene.marked.data.slice();
    scene.matte.alpha.forEach((value, i) => {
      if (value) noisy.set([142, 118, 96].map(v => v + Math.round(10 * (hash(i, 7) - 0.5))), i * 4);
    });
    expect(compareRemovalDrafts(fill, signals(flatScene, { width, height, data: noisy })).decidedBy).not.toBe('collapse');
  });

  it('keeps the incumbent when both drafts read clean, and still ties a mixed pair', () => {
    const scene = texturedCableScene(160, 120, 20);
    const near = signals(scene, ghostedContinuation(scene, 0.05, 20));
    const nearer = signals(scene, ghostedContinuation(scene, 0.02, 20));
    expect(Math.max(near.penalty, nearer.penalty)).toBeLessThan(0.3);
    expect(compareRemovalDrafts(near, nearer)).toEqual({ challengerWins: false, decidedBy: 'clean' });
    expect(compareRemovalDrafts(nearer, near)).toEqual({ challengerWins: false, decidedBy: 'clean' });
    const mixed = { ...near, seam: 30, penalty: 0.6 };
    const other = { ...near, smear: 0.9, penalty: 0.62 };
    expect(compareRemovalDrafts(mixed, other).decidedBy).toBe('tie');
  });
});

describe('removal competition on a live-shaped pair', () => {
  // The w11-watch shape: the measured removal and the donor refuse, so LaMa and the surround fill are the finalists.
  async function compete(markTop: number) {
    const scene = texturedCableScene(160, 120, markTop);
    const layer = { id: 'cable', kind: 'patch', where: { part: 'cable' }, source: { inpaint: 'lama' }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true,
    });
    expect(proposals.map(proposal => proposal.sourceKind))
      .toEqual(['inpaint:lama', 'inpaint:donor', 'op:remove-mark', 'fill:match-ring']);
    const lama = ghostedContinuation(scene, 0.3, markTop);
    const runSource = vi.fn<RunSourceFn>(async (source, crop, alpha, band) => {
      if ('inpaint' in source && source.inpaint === 'lama') return { ...crop, data: lama.data.slice() };
      if ('fill' in source) return runSourceWithContext(source, crop, alpha, band, {});
      throw new SourceUnavailableError('inpaint:donor', 'No verified same-photo donor patch was available.');
    });
    const rankCandidates = vi.fn<CandidateRankerFn>(async () => null);
    const result = await runLayerCompetition({
      layer, intent: 'Remove the cable.', baseRaster: scene.marked, matte: scene.matte, proposals, runSource,
      sharePreviews: true, rankCandidates,
    });
    return { result, rankCandidates, runSource };
  }

  it.each([0, 20])('decides LaMa over a flat fill on wood grain without a ranker call (mark top %i)', async markTop => {
    const { result, rankCandidates, runSource } = await compete(markTop);
    expect(runSource).toHaveBeenCalledTimes(4);
    expect(result?.candidates.map(candidate => candidate.proposal.sourceKind)).toEqual(['inpaint:lama', 'fill:match-ring']);
    expect(result?.candidates.every(candidate => candidate.score.passedHardChecks)).toBe(true);
    expect(result?.winner.proposal.sourceKind).toBe('inpaint:lama');
    expect(rankCandidates).not.toHaveBeenCalled();
    expect(result?.reviewerCalls).toBe(0);
  });
});
