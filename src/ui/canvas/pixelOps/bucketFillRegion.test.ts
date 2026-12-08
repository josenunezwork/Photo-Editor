import { describe, expect, it, vi } from 'vitest';

import type { LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection, type Selection } from '@/model/Selection';
import { SelectionSourceCache, type SelectionReadbackCompositor } from '@/tools/select/selectionSourceCache';
import type { WandSelectWorkerHost, WandSelectWorkerOutcome, WandSelectWorkerRunInput } from '@/tools/select/wandSelectWorkerHost';

import { computeBucketFillRegion, type BucketFillRegionRequest } from './bucketFillRegion';

const WIDTH = 4;
const HEIGHT = 3;

function setup(options: { witnessed?: boolean; workerOutcome?: (region: Selection) => WandSelectWorkerOutcome } = {}) {
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: WIDTH, height: HEIGHT });
  const document = createDocument({ name: 'Doc', width: WIDTH, height: HEIGHT, layers: [layer] });
  const state = { gpuGeneration: 1, stale: false, onWorkerRun: () => {} };
  const compositor: SelectionReadbackCompositor = {
    readLayerPixelsSrgb: () => ({ width: WIDTH, height: HEIGHT, data: new Uint8Array(WIDTH * HEIGHT * 4) }),
    readCompositePixelsSrgb: () => ({ width: WIDTH, height: HEIGHT, data: new Uint8Array(WIDTH * HEIGHT * 4) }),
    readLayerPixelsSrgbAsync: async () => ({ width: WIDTH, height: HEIGHT, data: new Uint8Array(WIDTH * HEIGHT * 4) }),
    ...(options.witnessed === false ? {} : {
      captureLayerResourceWitness: () => ({ gen: state.gpuGeneration }) as unknown as LayerResourceResidencyWitnessV1,
      layerResourceWitnessMatches: (witness: LayerResourceResidencyWitnessV1) =>
        (witness as unknown as { gen: number }).gen === state.gpuGeneration,
    }),
  };
  const workerRegion = createFullSelection(WIDTH, HEIGHT);
  const mainThreadRegion = createFullSelection(WIDTH, HEIGHT);
  const run = vi.fn(async (_input: WandSelectWorkerRunInput): Promise<WandSelectWorkerOutcome> => {
    state.onWorkerRun();
    return options.workerOutcome
      ? options.workerOutcome(workerRegion)
      : { kind: 'ok', selection: workerRegion, timings: { fillMs: 0, transformMs: 0, featherMs: 0, summaryMs: 0, totalMs: 0 }, uploadedSourceBytes: 0 };
  });
  const host = { run, nextIdentity: () => ({ requestId: 1, generation: 0, documentId: document.id, revision: document.revision }) } as unknown as WandSelectWorkerHost;
  const computeOnMainThread = vi.fn(() => mainThreadRegion);
  const request: BucketFillRegionRequest = {
    compositor,
    document,
    layer,
    sourceCache: new SelectionSourceCache(),
    samplePoint: (width, height) => (width === WIDTH && height === HEIGHT ? { x: 1, y: 2 } : null),
    options: { threshold: 15, criterion: 'composite', antialias: true, diagonal: false, contiguous: true },
    resolveWorkerHost: async () => host,
    computeOnMainThread,
    isStale: () => state.stale,
  };
  return { request, state, run, computeOnMainThread, workerRegion, mainThreadRegion };
}

describe('computeBucketFillRegion', () => {
  it('floods in the worker at the clicked source pixel, with no document mapping or feather', async () => {
    const { request, run, computeOnMainThread, workerRegion } = setup();
    await expect(computeBucketFillRegion(request)).resolves.toEqual({ kind: 'region', region: workerRegion });
    expect(run.mock.calls[0]![0]).toMatchObject({
      expectedWidth: WIDTH,
      expectedHeight: HEIGHT,
      operation: { kind: 'wand', x: 1, y: 2, options: request.options, layerToDocument: null, featherRadius: 0, buildBlockSummary: false },
    });
    expect(computeOnMainThread).not.toHaveBeenCalled();
  });

  it.each(['failed', 'cancelled'] as const)('keeps the click when the worker answers %s', async (kind) => {
    const { request, computeOnMainThread, mainThreadRegion } = setup({ workerOutcome: () => ({ kind, reason: 'x' }) });
    await expect(computeBucketFillRegion(request)).resolves.toEqual({ kind: 'region', region: mainThreadRegion });
    expect(computeOnMainThread).toHaveBeenCalledWith(expect.objectContaining({ width: WIDTH }), 1, 2, request.options);
  });

  it('drops a region whose source pixels changed while the worker ran', async () => {
    const { request, state, computeOnMainThread } = setup();
    state.onWorkerRun = () => { state.gpuGeneration += 1; };
    await expect(computeBucketFillRegion(request)).resolves.toEqual({ kind: 'dropped' });
    expect(computeOnMainThread).not.toHaveBeenCalled();
  });

  it('drops a region when the document moved on while the worker ran', async () => {
    const { request, state } = setup();
    state.onWorkerRun = () => { state.stale = true; };
    await expect(computeBucketFillRegion(request)).resolves.toEqual({ kind: 'dropped' });
  });

  it('hands an unwitnessed source back before waiting on the worker', async () => {
    const { request, run } = setup({ witnessed: false });
    await expect(computeBucketFillRegion(request)).resolves.toEqual({ kind: 'unwitnessed' });
    expect(run).not.toHaveBeenCalled();
  });

  it('drops a click outside the source', async () => {
    const { request, run } = setup();
    await expect(computeBucketFillRegion({ ...request, samplePoint: () => null })).resolves.toEqual({ kind: 'dropped' });
    expect(run).not.toHaveBeenCalled();
  });
});
