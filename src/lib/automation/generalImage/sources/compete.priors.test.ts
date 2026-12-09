import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { Layer, Raster, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { extractMatteCrop, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { padPixelRect } from '@/lib/automation/generalImage/nativeRoiExecution';
import { operationTestPhoto } from '@/lib/automation/generalImage/operationTestFixtures';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModelBuilder';
import {
  PRIOR_PRUNE_MIN_CANDIDATES, proposeLayerCandidates, proposeLayerCandidatesPruned, runLayerCompetition,
  type RunLayerCompetitionInput,
} from './compete';
import { parseSource } from '@/lib/automation/generalImage/layerProgramContract';
import { runSourceWithContext } from './index';
import {
  addSourcePriorObservations, emptySourcePriorTable, type SourcePriorFeatures, type SourcePriorOutcome,
} from './sourcePriorTable';

type PatchLayer = Extract<Layer, { kind: 'patch' }>;
const REVISION = 'toolkit-prior-test';
const FEATURES: SourcePriorFeatures = {
  requestClass: 'remove-object', surfaceKind: 'flat', grounding: 'tier0-corner', transmittance: 'opaque',
  periodicity: 'aperiodic', sizeBand: 'small',
};
const workers = { inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true } as const;
const markLayer = (source: Source, detail: PatchLayer['detail'] = 'none'): PatchLayer =>
  ({ id: 'mark', kind: 'patch', where: { part: 'mark' }, source, detail });
const priorOf = (kinds: readonly string[], outcome: SourcePriorOutcome = 'refused', times = 30, revision = REVISION) =>
  ({
    table: addSourcePriorObservations(emptySourcePriorTable(REVISION), kinds.flatMap(sourceKind =>
      Array.from({ length: times }, () => ({ features: FEATURES, sourceKind, outcome })))),
    features: FEATURES, toolkitRevision: revision,
  });
const kindsOf = (list: readonly { sourceKind: string }[]) => list.map(candidate => candidate.sourceKind);

describe('proposeLayerCandidates with source priors', () => {
  const layer = markLayer({ fill: 'match-ring' }, 'preserve-hf');

  it('is exactly the old output with no prior, an empty table, thin evidence or another toolkit revision', () => {
    const main = proposeLayerCandidates(layer, workers);
    expect(proposeLayerCandidates(layer, { ...workers, sourcePrior: priorOf([]) })).toEqual(main);
    expect(proposeLayerCandidates(layer, { ...workers, sourcePrior: priorOf(['inpaint:lama'], 'refused', 5) })).toEqual(main);
    expect(proposeLayerCandidates(layer, { ...workers, sourcePrior: priorOf(['inpaint:lama'], 'refused', 30, 'other') })).toEqual(main);
    expect(proposeLayerCandidatesPruned(layer, workers).skipped).toEqual([]);
  });

  it('drops a source with enough evidence, keeps the baseline, relabels, and returns the fallback list', () => {
    const main = proposeLayerCandidates(layer, workers);
    expect(kindsOf(main)).toContain('inpaint:lama');
    const pruned = proposeLayerCandidatesPruned(layer, { ...workers, sourcePrior: priorOf(['inpaint:lama']) });
    expect(kindsOf(pruned.proposals)).not.toContain('inpaint:lama');
    expect(kindsOf(pruned.skipped)).toEqual(['inpaint:lama']);
    expect(pruned.proposals[0]!.id).toBe('mark:baseline');
    expect(pruned.proposals.map(candidate => candidate.label)).toEqual(['A', 'B', 'C']);
    expect(pruned.unpruned).toEqual(main);
    expect(proposeLayerCandidates(layer, { ...workers, sourcePrior: priorOf(['inpaint:lama']) })).toEqual(pruned.proposals);
  });

  it('never drops the planned baseline and keeps at least two candidates, restoring skipped ones in order', () => {
    const baselineKind = kindsOf(proposeLayerCandidates(layer, workers))[0]!;
    const everything = ['fill:match-ring', 'inpaint:donor', 'inpaint:lama', 'op:remove-mark'];
    const pruned = proposeLayerCandidatesPruned(layer, { ...workers, sourcePrior: priorOf(everything) });
    expect(pruned.proposals.length).toBeGreaterThanOrEqual(PRIOR_PRUNE_MIN_CANDIDATES);
    expect(pruned.proposals[0]!.id).toBe('mark:baseline');
    expect(kindsOf(pruned.proposals)).toContain(baselineKind);
    expect(pruned.proposals.map(candidate => candidate.label)).toEqual(['A', 'B', 'C', 'D'].slice(0, pruned.proposals.length));
    expect([...pruned.proposals, ...pruned.skipped].map(candidate => candidate.id).sort())
      .toEqual(pruned.unpruned.map(candidate => candidate.id).sort());
  });
});

describe('competition on a saved synthetic input', () => {
  const rasterHash = (raster: Raster) => createHash('sha256').update(raster.data).digest('hex');
  const fixture = (sourcePrior?: ReturnType<typeof priorOf>) => {
    const pixels = operationTestPhoto(true);
    const scene = buildTier0SceneModel({ pixels, nativeSize: pixels, documentRevision: 'prior-wire' })!;
    const baseRaster = { ...scene.source, data: scene.source.data.slice() };
    const layer: PatchLayer = {
      id: 'corner', kind: 'patch', where: { part: 'corner-mark:bottom-right' },
      source: { op: 'remove-corner-mark', params: { corner: 'bottom-right' } }, detail: 'none',
    };
    const atlas = scene.toPartAtlas();
    const resolved = resolveMatte(layer.where, layer.protect, atlas, 'working');
    const roi = padPixelRect(resolved.roi, pixels, 12);
    const matte = { ...resolved, ...extractMatteCrop(resolved, pixels, roi), roi, edge: undefined };
    let calls = 0;
    const render = vi.fn<RunSourceFn>(async (source, crop, alpha, band) => {
      calls++;
      return runSourceWithContext(source, crop, alpha, band, { sceneModel: scene });
    });
    const input: RunLayerCompetitionInput = {
      layer, intent: 'Clear the corner badge.', baseRaster, matte,
      runSource: Object.assign(render, { forCompetition: () => render }), sharePreviews: false,
      proposals: proposeLayerCandidates(layer, { ...workers, ...(sourcePrior ? { sourcePrior } : {}) }),
      stage: { atlas, grid: 'working', frame: null },
    };
    return { input, calls: () => calls };
  };

  it('pruning only candidates that lost gives the same winner and saves their worker calls', async () => {
    const control = fixture();
    const main = await runLayerCompetition(control.input);
    expect(main).not.toBeNull();
    const winnerKind = main!.winner.proposal.sourceKind;
    const losers = main!.candidates.filter(c => c.proposal.id !== main!.winner.proposal.id && !c.proposal.id.endsWith(':baseline')).map(c => c.proposal.sourceKind);
    const refusedKinds = main!.refused.map(r => r.proposal.sourceKind);
    expect(losers.length + refusedKinds.length).toBeGreaterThan(0);
    const branch = fixture(priorOf([...losers, ...refusedKinds], 'lost'));
    const pruned = await runLayerCompetition(branch.input);
    expect(pruned!.winner.proposal.sourceKind).toBe(winnerKind);
    expect(rasterHash(pruned!.winner.raster)).toBe(rasterHash(main!.winner.raster));
    expect(branch.input.proposals.length).toBeLessThan(control.input.proposals.length);
    // Worker calls saved: one render per skipped candidate.
    expect(control.calls() - branch.calls()).toBe(control.input.proposals.length - branch.input.proposals.length);
    expect(control.calls() - branch.calls()).toBeGreaterThan(0);
  });
});

describe('measured removal lamaCompetes follows the pruned list', () => {
  const layer = markLayer({ fill: 'match-ring' }, 'preserve-hf');
  const markOf = (list: readonly { id: string; source: Source }[]) => list.find(c => c.id === 'mark:remove-mark');
  const flag = (c: { source: Source } | undefined) =>
    (c!.source as { params: Record<string, unknown> }).params.lamaCompetes;

  it('drops the flag when the prior prunes inpaint:lama, so the embedded LaMa runs', () => {
    const main = proposeLayerCandidates(layer, workers);
    expect(flag(markOf(main))).toBe(true);
    const pruned = proposeLayerCandidatesPruned(layer, { ...workers, sourcePrior: priorOf(['inpaint:lama']) });
    expect(kindsOf(pruned.proposals)).not.toContain('inpaint:lama');
    const mark = markOf(pruned.proposals);
    expect(mark).toBeDefined();
    expect(flag(mark)).toBeUndefined();
    expect(parseSource(mark!.source)).not.toBeNull();
    expect(flag(markOf(pruned.unpruned))).toBe(true);
  });

  it('keeps proposals identical when nothing is pruned or no prior is given', () => {
    const main = proposeLayerCandidates(layer, workers);
    expect(JSON.stringify(proposeLayerCandidates(layer, { ...workers, sourcePrior: priorOf([]) }))).toBe(JSON.stringify(main));
    expect(JSON.stringify(proposeLayerCandidatesPruned(layer, workers).proposals)).toBe(JSON.stringify(main));
    const keepsLama = proposeLayerCandidatesPruned(layer, { ...workers, sourcePrior: priorOf(['inpaint:donor']) });
    expect(kindsOf(keepsLama.proposals)).toContain('inpaint:lama');
    expect(flag(markOf(keepsLama.proposals))).toBe(true);
  });
});
