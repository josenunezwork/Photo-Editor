import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { creativeAssignmentRegionFixtureV1, creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createSessionDenoiseRunnerV1, prepareDenoisePreviewDocumentV1, splitCreativeAssignmentGraphV1 } from './creativePartnerGeometryAndDenoise';
import { commitFullSizeSubjectFrameOrShadowKeepV1, computeFullSizeDenoiseV1, createCreativePartnerKeepGuardV1 } from './creativePartnerKeepCommits';

const filterRuns = vi.hoisted(() => [] as { method: string; params: object; width: number; height: number }[]);
vi.mock('@/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory', () => ({
  createWholeLayerFilterWorkerHost: () => ({
    busy: false, dispose: () => {}, nextIdentity: () => ({}),
    measurePhotoDenoise: async ({ pixels }: { pixels: Uint8ClampedArray }) => ({ noise: '', jpegRepair: '', pixels }),
    run: async ({ method, params, width, height, pixels }: { method: string; params: object; width: number; height: number; pixels: Uint8ClampedArray }) => {
      filterRuns.push({ method, params, width, height });
      return { kind: 'ok', width, height, data: pixels };
    },
  }),
}));

describe('Ask noise reduction', () => {
  it('cleans every pixel of a large photo on Keep, with the filter and window its draft used', async () => {
    const runner = createSessionDenoiseRunnerV1(), { signal } = new AbortController();
    await runner.run(new Uint8Array(1792 * 2 * 4), 1792, 2, 32, signal);
    const source = { width: 4000, height: 3, data: new Uint8Array(4000 * 3 * 4).map((_, i) => i) };
    const kept = await computeFullSizeDenoiseV1(source, 500, signal, runner.run);
    runner.dispose();

    const filter = { method: 'denoiseImage', params: { patchRadius: 4, searchRadius: 7, grainWindow: 1, h: 32, noise: '', jpegRepair: '' } };
    expect(filterRuns).toEqual([{ ...filter, width: 1792, height: 2 }, { ...filter, width: 4000, height: 3 }]);
    expect(kept).toEqual(source.data);
  });

  it('sizes the photo\'s own filters to the smaller noise draft', async () => {
    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 4000, height: 3000 });
    photo.effects = [{ id: 'blur', type: 'gaussian-blur', enabled: true, params: { stdDevX: 20, stdDevY: 10 } }];
    const document = createDocument({ name: 'Photo', width: 4000, height: 3000, layers: [photo] });
    const renderer = {
      invalidate: vi.fn(), whenGpuIdle: () => Promise.resolve(), installLayerPixelsCheckedAsync: () => Promise.resolve(true),
      captureCompositeSample: () => ({ width: 1000, height: 750, data: new Uint8Array(1000 * 750 * 4) }),
    } as unknown as Compositor;
    const draft = await prepareDenoisePreviewDocumentV1({
      compiledDocument: document, sourceDocument: document, renderer, denoisePermille: 500,
      signal: new AbortController().signal, runDenoise: pixels => Promise.resolve(pixels),
    });
    expect(draft?.document.layers[0]?.sourceSize).toEqual({ w: 1000, h: 750 });
    expect(draft?.document.layers[0]?.effects[0]?.params).toEqual({ stdDevX: 5, stdDevY: 2.5 });
    expect(photo.effects[0]!.params.stdDevX).toBe(20);
  });
});

describe('Ask subject composition', () => {
  afterEach(() => useEditorStore.getState().setDocument(null));

  it('renders the solid backdrop and contact shadow together while leaving exposure editable', () => {
    const source = creativeAssignmentSourceFixtureV1();
    const region = creativeAssignmentRegionFixtureV1();
    const graph: CreativeAssignmentGraphV1 = {
      version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, regions: [region], protection: null,
      operations: [
        { kind: 'exposure', exposureMilliEv: 350, scope: { kind: 'whole-photo' }, instanceId: 'exposure' },
        { kind: 'floor-shadow', strengthPermille: 500, scope: { kind: 'whole-photo' }, instanceId: 'shadow' },
        { kind: 'color-fill', redByte: 255, greenByte: 255, blueByte: 255, opacityPermille: 1000, transparentPermille: 0,
          scope: { kind: 'region', regionId: region.regionId }, instanceId: 'backdrop' },
      ],
    };
    const split = splitCreativeAssignmentGraphV1(graph);
    expect(split.backdropRgb).toEqual([255, 255, 255]);
    expect(split.floorShadow?.strengthPermille).toBe(500);
    expect(split.mappedGraph.operations).toEqual([graph.operations[0]]);
    expect(split.mappedGraph.regions).toEqual([]);
    expect(graph.operations).toHaveLength(3);
  });

  it('keeps the exact old document and History when installing a full-size framed raster fails', async () => {
    const width = 32, height = 64;
    const layer = createRasterLayer({ name: 'Cutout', width, height });
    const document = createDocument({ name: 'Cutout photo', width, height, layers: [layer], activeLayerId: layer.id });
    useEditorStore.getState().setDocument(document);
    const before = useEditorStore.getState().document!;
    const history = useEditorStore.getState().history;
    const data = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 4; y < 60; y++) {
      for (let x = 4; x < 28; x++) {
        const index = y * width + x;
        alpha[index] = 255;
        data.set([20, 50, 110, 255], index * 4);
      }
    }
    const bridge = { disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
    useEditorStore.setState({ resourceBridge: bridge });
    const installLayerPixelsChecked = vi.fn(() => false);
    const renderer = {
      isContextLost: () => false, readLayerPixelsSrgbAsync: async () => ({ width, height, data }),
      installLayerPixelsChecked, invalidate: vi.fn(),
    } as unknown as Compositor;
    const frameSubject = { kind: 'frame-subject', square: 1, marginPermille: 75 } as const;
    try {
      const keep = (getFullAlpha: () => Promise<Uint8Array>, sourceCurrent: () => boolean, sourceAlphaCutout = false) => commitFullSizeSubjectFrameOrShadowKeepV1({
        beforeDocument: before, afterModelDocument: before, renderer, bridge,
        guard: createCreativePartnerKeepGuardV1({ document: before, history, bridge, renderer, sourceCurrent }),
        frameSubject, floorShadow: null, backdropRgb: sourceAlphaCutout ? null : [255, 255, 255], transparentBackdrop: false, hasModelAdjustments: false,
        context: { getWorking: async () => ({ width, height, alpha, sourceAlphaCutout }), getFullAlpha },
        graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
          operations: [{ ...frameSubject, instanceId: 'frame', scope: { kind: 'whole-photo' } }] },
        signal: new AbortController().signal,
      });
      const outcome = await keep(async () => alpha, () => true, true);
      expect(installLayerPixelsChecked).toHaveBeenCalledOnce();
      expect(outcome).toEqual({ code: 'refused', reason: 'publication-refused' });
      let stored = true;
      expect(await keep(async () => { stored = false; return alpha; }, () => stored)).toEqual({ code: 'refused', reason: 'stale-source' });
      expect(installLayerPixelsChecked).toHaveBeenCalledOnce();
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history).toBe(history);
    } finally {
      useEditorStore.setState({ resourceBridge: null });
    }
  });
});
