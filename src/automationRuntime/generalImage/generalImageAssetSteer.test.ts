import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram, type LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import {
  assetPlacementHonoursBox,
  collectExecutedAssetPlacements,
  steeredAssetBoxOf,
  steerProgramParam,
} from '@/lib/automation/generalImage/layerProgramSteering';
import type { LayerProgram, NormRect, PartAtlas, PixelRect, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { adaptResolveMatteForRunner } from './layerProgramFlow';

// A flat panel with a dark vent cut out of its matte: placing a graphic on the vent is impossible.
const PANEL = { left: 0.1, top: 0.15, right: 0.9, bottom: 0.85 } as const;
const VENT = { left: 0.55, top: 0.25, right: 0.8, bottom: 0.75 } as const;

interface PanelScene {
  readonly raster: Raster;
  readonly panel: Uint8Array;
}

function makePanelScene(width: number, height: number): PanelScene {
  const panel = new Uint8Array(width * height);
  const data = new Uint8Array(width * height * 4);
  const inside = (x: number, y: number, r: typeof PANEL | typeof VENT) =>
    x >= Math.floor(r.left * width) && x < Math.floor(r.right * width) && y >= Math.floor(r.top * height) && y < Math.floor(r.bottom * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const onPanel = inside(x, y, PANEL);
      const onVent = inside(x, y, VENT);
      if (onPanel && !onVent) panel[i] = 255;
      const tone = onVent ? 38 : onPanel ? 196 + Math.round(10 * (x / width - 0.5)) : 72;
      data.set([tone, tone - 2, tone - 6, 255], i * 4);
    }
  }
  return { raster: { width, height, data }, panel };
}

function cropMask(mask: Uint8Array, width: number, roi?: PixelRect): Uint8Array {
  if (!roi) return mask;
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) out.set(mask.subarray((roi.y + y) * width + roi.x, (roi.y + y) * width + roi.x + roi.width), y * roi.width);
  return out;
}

function makeAtlas(working: PanelScene, native: PanelScene): PartAtlas {
  return {
    workingSize: working.raster,
    nativeSize: native.raster,
    listParts: () => ['panel'],
    listPicks: () => [],
    isReliable: ref => 'part' in ref && ref.part === 'panel',
    getPartMeta: ref => 'part' in ref && ref.part === 'panel'
      ? { id: 'panel', kind: 'surface', label: 'Panel', box: { left: 1000, top: 1500, right: 9000, bottom: 8500 }, coverage: 0.5, dominantRgb: [196, 194, 190], reliable: true }
      : null,
    getMask: (ref, grid, roi) => {
      if (!('part' in ref) || ref.part !== 'panel') return null;
      const scene = grid === 'working' ? working : native;
      return cropMask(scene.panel, scene.raster.width, roi);
    },
  };
}

function makeLogo(): GeneralImageAsset {
  const width = 48, height = 24;
  const data = new Uint8Array(width * height * 4);
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      if (x < 10 || y < 7 || y >= height - 7 || (x >= 26 && x < 32)) data.set([28, 80, 170, 255], (y * width + x) * 4);
    }
  }
  return { id: 'logo', name: 'logo.png', role: 'reference', ...encodeGeneralImagePixels(width, height, data)! };
}

const noopWorker: GeneralImageWorkerPort = {
  status: async () => { throw new Error('No worker call expected.'); },
  propose: async () => { throw new Error('No planner call expected.'); },
  imageEdit: async () => { throw new Error('No image call expected.'); },
  experiment: async () => { throw new Error('No worker call expected.'); },
  cancel: async () => {},
};

function programWithMark(box: NormRect): LayerProgram {
  return {
    programId: 'asset-steer', sourceSha256: 'd'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
    pre: [{ id: 'place-logo', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark', box }, detail: 'none' }],
  };
}

function setup(working: PanelScene, native: PanelScene) {
  const atlas = makeAtlas(working, native);
  const logo = makeLogo();
  const sourceAsset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(working.raster.width, working.raster.height, working.raster.data)! };
  const dispatchGenerativeSource = vi.fn(async () => { throw new Error('No paid call expected.'); });
  const runSource: RunSourceFn = createGeneralImageProgramWorkerSources(noopWorker, {
    source: sourceAsset, workingBytes: working.raster.data, nativeSize: native.raster,
    assets: [sourceAsset, logo], layerSources: [], sceneModel: null, taskId: 'asset-steer',
    signal: AbortSignal.timeout(60_000), allowMarkReplaceCleanPlate: () => false, dispatchGenerativeSource,
  });
  const cache = createLayerRenderCache();
  const run = (program: LayerProgram, target: 'preview' | 'native-keep' = 'preview', freshCache = false) => executeLayerProgram({
    program, atlas, target, workingSource: working.raster, nativeSource: native.raster,
    cache: freshCache ? createLayerRenderCache() : cache,
    resolveMatte: adaptResolveMatteForRunner(), runSource, writePermissionMask: { size: native.raster, alpha: native.panel },
  });
  return { run, dispatchGenerativeSource };
}

function maxDelta(a: Raster, b: Raster): number {
  let max = 0;
  for (let i = 0; i < a.data.length; i++) max = Math.max(max, Math.abs(a.data[i]! - b.data[i]!));
  return max;
}

function writesOutsideMatte(before: Raster, after: Raster, allowed: Uint8Array): number {
  let count = 0;
  for (let i = 0; i < allowed.length; i++) {
    if (allowed[i] !== 0) continue;
    const p = i * 4;
    if (after.data[p] !== before.data[p] || after.data[p + 1] !== before.data[p + 1] || after.data[p + 2] !== before.data[p + 2]) count += 1;
  }
  return count;
}

function placementOf(execution: LayerProgramExecutionResult): NormRect | undefined {
  return collectExecutedAssetPlacements(execution.retainedPatches)['place-logo'];
}

describe('placed-graphic steering on the device', () => {
  it('re-renders a moved graphic locally and refuses a box moved onto an obstacle without writing outside the matte', async () => {
    const working = makePanelScene(400, 300);
    const native = makePanelScene(800, 600);
    const { run, dispatchGenerativeSource } = setup(working, native);
    const base = programWithMark({ left: 1500, top: 3000, right: 4000, bottom: 5500 });

    const first = await run(base);
    const firstPlaced = placementOf(first);
    expect(firstPlaced).toBeDefined();
    expect(assetPlacementHonoursBox(steeredAssetBoxOf(base, 'place-logo')!, firstPlaced)).toBe(true);
    expect(writesOutsideMatte(working.raster, first.raster, working.panel)).toBe(0);

    // A nudge along clear panel re-renders where it was put.
    const nudged = steerProgramParam(base, { kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.5 })!;
    const startedAt = performance.now();
    const second = await run(nudged);
    const steerMs = performance.now() - startedAt;
    expect(assetPlacementHonoursBox(steeredAssetBoxOf(nudged, 'place-logo')!, placementOf(second))).toBe(true);
    expect(second.raster.data).not.toEqual(first.raster.data);
    expect(writesOutsideMatte(working.raster, second.raster, working.panel)).toBe(0);

    // Onto the vent: the fitter cannot place it there, so the steer is refused (the task keeps the previous draft).
    const ontoVent = steerProgramParam(base, { kind: 'asset-offset-x', layerId: 'place-logo', centerX: (VENT.left + VENT.right) / 2 })!;
    const refusedRun = await run(ontoVent);
    expect(assetPlacementHonoursBox(steeredAssetBoxOf(ontoVent, 'place-logo')!, placementOf(refusedRun))).toBe(false);
    expect(writesOutsideMatte(working.raster, refusedRun.raster, working.panel)).toBe(0);
    expect(dispatchGenerativeSource).not.toHaveBeenCalled();
    console.log(`asset steer re-render ${steerMs.toFixed(1)} ms at ${working.raster.width}x${working.raster.height}`);
  });

  it('keeps native Keep equal to a cold native render of a steered placement on a 12 MP photo', async () => {
    const working = makePanelScene(400, 300);
    const native = makePanelScene(4000, 3000);
    const { run } = setup(working, native);
    const steered = steerProgramParam(programWithMark({ left: 1500, top: 3000, right: 4000, bottom: 5500 }),
      { kind: 'asset-scale', layerId: 'place-logo', width: 0.3 })!;

    const draft = await run(steered);
    const retained = buildLayerProgramOperationRaster(draft);
    const descriptor = retained.programSteps?.find(step => step.kind === 'masked-patch');
    expect(descriptor?.kind === 'masked-patch' && descriptor.patch.nativeReplay
      && (descriptor.patch.nativeReplay.kind === 'surface-asset' || descriptor.patch.nativeReplay.kind === 'flat-asset')
      && descriptor.patch.nativeReplay.box).toEqual(steeredAssetBoxOf(steered, 'place-logo'));
    const kept = await renderNativeLayerProgramPublication(native.raster, retained.programSteps!, AbortSignal.timeout(120_000), native.panel);
    const cold = await run(steered, 'native-keep', true);
    const keepVsColdMaxDelta = maxDelta(kept.after, cold.raster);
    expect(keepVsColdMaxDelta).toBe(0);
    expect(kept.after.data).not.toEqual(native.raster.data);
    expect(writesOutsideMatte(native.raster, kept.after, native.panel)).toBe(0);
    console.log(`asset steer 12 MP keepVsColdMaxDelta=${keepVsColdMaxDelta}`);
  }, 180_000);
});

describe('placed-graphic steering in an Ask task', () => {
  it('seeds a box-less mark from its draft, re-renders with no planner call, and keeps the draft when moved onto an obstacle', async () => {
    const scene = makePanelScene(200, 150);
    const atlas = makeAtlas(scene, scene);
    const logo = makeLogo();
    const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(200, 150, scene.raster.data)! };
    const part = { pick: 1, id: 'panel', kind: 'surface', label: 'Panel', box: { left: 1000, top: 1500, right: 9000, bottom: 8500 }, reliable: true } as const;
    const wire: LayerProgramWireScene = {
      native: { width: 200, height: 150 }, working: { width: 200, height: 150 }, backdrop: 'plain',
      subject: { x: 20, y: 22, width: 160, height: 105 }, tilt: null, corners: [], logoReference: true, upscale: false, parts: [part],
    };
    const pre = [{ id: 'place-logo', kind: 'patch' as const, where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark' as const }, detail: 'none' as const }];
    const intent = [{ id: 'i-logo', layerId: 'place-logo', say: 'Put the logo on the panel.' }];
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
      kind: 'layer-program-plan', queries: [], pre, reframe: null, post: [], intent, summary: 'Place the logo.',
    }));
    const binding = { documentId: 'doc', revision: 1, generation: 1 };
    const canvas: GeneralImageCanvasPort = {
      publish: vi.fn(async () => ({ status: 'published' as const, layerId: 'layer', historyEntryId: 'history', form: 'replacement' as const, binding, sourceKey: 'kept' })),
      capture: async () => ({ binding: { ...binding, revision: 2 }, asset: source, sourceKey: 'kept' }),
    } as GeneralImageCanvasPort;
    const worker: GeneralImageWorkerPort = {
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
      propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({ scene: wire, atlas }),
        groundQuery: async entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: part.box }),
        review: async () => ({ state: 'clean', doubts: [] }),
      },
    });
    onTestFinished(() => controller.dispose());
    const input: GeneralImageTaskInput = {
      goal: 'Put the logo on the panel', assets: [source, logo], binding, sharePreviews: false, requireInitialPlan: true,
      sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000,
    };
    await controller.start(input);
    const ready = controller.getSnapshot();
    expect(ready.phase, ready.error ?? ready.summary ?? undefined).toBe('ready');
    const plannerCalls = propose.mock.calls.length;
    const selected = ready.candidates.find(candidate => candidate.id === ready.selectedCandidateId)!;
    const seed = selected.assetPlacements?.['place-logo'];
    expect(seed).toBeDefined();

    // Move it down along clear panel: a local re-render seeded from the draft's own placement.
    expect(await controller.steerLayerProgram?.({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 })).toBe(true);
    const moved = controller.getSnapshot();
    const movedBox = steeredAssetBoxOf(moved.layerProgram!, 'place-logo')!;
    expect(movedBox.right - movedBox.left).toBe(seed!.right - seed!.left);
    expect((movedBox.top + movedBox.bottom) / 2).toBeCloseTo(6000, -1);
    expect(moved.selectedCandidateId).not.toBe(selected.id);
    expect(propose.mock.calls.length).toBe(plannerCalls);

    // Onto the vent: refused, the previous draft and program stay.
    expect(await controller.steerLayerProgram?.({ kind: 'asset-offset-x', layerId: 'place-logo', centerX: (VENT.left + VENT.right) / 2 })).toBe(false);
    const after = controller.getSnapshot();
    expect(after.selectedCandidateId).toBe(moved.selectedCandidateId);
    expect(after.layerProgram).toBe(moved.layerProgram);
    expect(steeredAssetBoxOf(after.layerProgram!, 'place-logo')).toEqual(movedBox);
    expect(propose.mock.calls.length).toBe(plannerCalls);
    expect(canvas.publish).not.toHaveBeenCalled();
  });
});
