// es-memolive: every review turn of one flow hands the crop ranker the same `before` buffer (the task's working source),
// so the kernel's per-source memos (null-subject rim, control-crop edge energy) hit live on turns 2..N. A new task (a
// fresh source buffer) or an edited source is a new identity. The real kernel runs; the wrapper only records identity.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runSource } from '@/lib/automation/generalImage/sources';
import type { Doubt, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { controlEnergyStats, subjectRimStats } from '@/lib/automation/generalImage/criticCoverageKernel';
import { runLayerProgramFlow } from './layerProgramFlow';

const calls: { before: Uint8Array; review: number }[] = [];
const shapes: string[] = [];
let reviewTurn = 0;
vi.mock('@/lib/automation/generalImage/criticCoverageKernel', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/criticCoverageKernel')>();
  return {
    ...actual,
    rankCrops: (...args: Parameters<typeof actual.rankCrops>) => {
      calls.push({ before: args[0].data, review: reviewTurn });
      return actual.rankCrops(...args);
    },
    rankCropsWithOptions: (...args: Parameters<typeof actual.rankCropsWithOptions>) => {
      calls.push({ before: args[0].data, review: reviewTurn });
      return actual.rankCropsWithOptions(...args);
    },
  };
});

const W = 64, H = 64;
const makeSource = (shade = 0): Raster => {
  const data = new Uint8Array(W * H * 4);
  // Textured enough that the edge-energy and rim planes are non-trivial.
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = Math.floor(i / W);
    const v = ((x * 7 + y * 13) % 64) + 150 + shade;
    data.set([v, v - 10, v - 20, 255], i * 4);
  }
  return { width: W, height: H, data };
};
const mask = new Uint8Array(W * H);
for (let y = 40; y < 56; y++) mask.fill(255, y * W + 40, y * W + 56);
const atlas: PartAtlas = {
  workingSize: { width: W, height: H }, nativeSize: { width: W, height: H },
  getMask: ref => 'pick' in ref && ref.pick === 2 ? mask : null,
  isReliable: () => true, listPicks: () => [2], listParts: () => [],
};
const scene: LayerProgramWireScene = {
  native: { width: W, height: H }, working: { width: W, height: H }, backdrop: 'plain', subject: null, tilt: null,
  corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: { left: 6250, top: 6250, right: 8750, bottom: 8750 }, reliable: true }],
};
const layer = { id: 'fill', kind: 'patch', where: { pick: 2 }, source: { fill: [200, 200, 200] }, detail: 'none' } as const;
const program: LayerProgram = {
  programId: 'memo-live', sourceSha256: 'c'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
  intent: [{ id: 'fill', layerId: layer.id, say: 'Fill the badge.' }], pre: [layer], reframe: null, post: [],
};
const doubt: Doubt = {
  layerId: 'fill', primitive: 'surface', about: 'what', from: 'review', gating: true, repairable: true,
  box: { left: 6250, top: 6250, right: 8750, bottom: 8750 }, note: 'The fill shows a faint texture mismatch.',
};

async function runTask(workingSource: Raster, repairFindingFeasibility = false) {
  let fill = 120;
  let reviews = 0;
  const outcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program, workingSource,
    scene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
    steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    resolveMatte, runSource, groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    // A repair of a tracked review finding is re-read as a delta review, which ranks no crops; off here so every turn
    // is a full review (the turns the memo serves). The delta case is pinned separately below.
    repairFindingFeasibility,
    // Two repair rungs after the first review: three review turns on one source.
    nextRepair: (active, open) => {
      const tried = new Set(active.attempts.map(attempt => attempt.rung));
      const rung = ['model:repair-layer', 'model:repair-layer-again'].find(item => !tried.has(item));
      return rung ? { kind: 'model-prompt', layerId: open.layerId, mode: 'repair-layer', rung, doubt: open }
        : { kind: 'cannot-meet', layerId: open.layerId, reason: 'No safe repair.', doubt: open };
    },
    propose: async () => {
      fill += 30;
      return { kind: 'layer-program-repair', targetLayerId: layer.id, reframe: null, summary: 'Refill.', queries: [],
        replacementLayers: [{ ...layer, source: { fill: [fill, fill, fill] } }] };
    },
    review: async (_overview, crops, _intent, _grounding, _targets, delta) => {
      reviews += 1;
      shapes.push(`${crops.length}${delta ? 'd' : ''}`);
      reviewTurn = reviews + 1; // the ranker runs before the next review call; label it with that call's turn
      return { state: 'look', doubts: [doubt] };
    },
  });
  return { outcome, reviews };
}

beforeEach(() => {
  calls.length = 0;
  shapes.length = 0;
  reviewTurn = 1;
});

describe('review turns of one flow share the working source buffer', () => {
  it('passes one before identity across three review turns, and the kernel memo hits on turns 2..3', async () => {
    const source = makeSource();
    const rimHits0 = subjectRimStats.memoHits, energyHits0 = controlEnergyStats.memoHits;
    const energyBuilt0 = controlEnergyStats.computed;
    const { reviews } = await runTask(source);
    const turns = new Set(calls.map(call => call.review));
    const energyHits = controlEnergyStats.memoHits - energyHits0;
    const rimHits = subjectRimStats.memoHits - rimHits0;
    console.info(`memo-live: reviews=${reviews} rankerCalls=${calls.length} turns=${[...turns].join(',')} `
      + `identities=${new Set(calls.map(call => call.before)).size} energyBuilt=${controlEnergyStats.computed - energyBuilt0} `
      + `energyHits=${energyHits} rimHits=${rimHits} reviewCrops=${shapes.join(',')}`);
    expect(reviews).toBeGreaterThanOrEqual(3);
    // Rule 12: the production flow reaches the ranker on every review turn.
    for (const turn of [1, 2, 3]) expect(turns.has(turn)).toBe(true);
    expect(new Set(calls.map(call => call.before)).size).toBe(1);
    expect(calls[0]!.before).toBe(source.data);
    // Built once for this buffer, reused on later turns.
    expect(controlEnergyStats.computed - energyBuilt0).toBe(1);
    expect(energyHits + rimHits).toBeGreaterThan(0);
    expect(energyHits).toBeGreaterThanOrEqual(2);
  });

  it('is a new identity for a new task and for an edited source', async () => {
    const first = makeSource();
    await runTask(first);
    const firstIds = new Set(calls.map(call => call.before));
    calls.length = 0; reviewTurn = 1;
    // A new task decodes its own source: same pixels, new buffer.
    const second: Raster = { ...first, data: first.data.slice() };
    const energyBuilt0 = controlEnergyStats.computed;
    await runTask(second);
    const secondIds = new Set(calls.map(call => call.before));
    expect(secondIds.size).toBe(1);
    expect([...secondIds][0]).toBe(second.data);
    expect(firstIds.has(second.data)).toBe(false);
    expect(controlEnergyStats.computed - energyBuilt0).toBe(1);
    calls.length = 0; reviewTurn = 1;
    // An edited source is a different buffer with different bytes: it ranks against itself, never the old memo.
    const edited = makeSource(5);
    await runTask(edited);
    expect(new Set(calls.map(call => call.before))).toEqual(new Set([edited.data]));
  });

  it('ranks nothing on a delta re-review of a tracked finding, so only full reviews use the memo', async () => {
    const source = makeSource();
    const { reviews } = await runTask(source, true);
    console.info(`memo-live delta: reviews=${reviews} rankerCalls=${calls.length} reviewCrops=${shapes.join(',')}`);
    expect(reviews).toBeGreaterThanOrEqual(3);
    expect(shapes.slice(1).every(shape => shape === '0d')).toBe(true);
    expect(calls.every(call => call.review === 1 && call.before === source.data)).toBe(true);
  });
});
