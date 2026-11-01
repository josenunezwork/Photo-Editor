import { describe, expect, it, vi } from 'vitest';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { Compositor } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CreativeShowCandidateInputV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { DisplayedTransientFrameV1 } from './agentDisplayedTransientFrameInspection';
import { createCreativeCanvasSessionV1, createCreativeSessionCanvasHostV1, type CreativeCanvasSessionDependenciesV1, type CreativeCanvasHostDependenciesV1 } from './creativeSessionCanvasHost';

function fixture() {
  const document = createDocument({ id: 'source', name: 'Source', width: 2, height: 2 });
  const history = {};
  const environment = { document, history, bridge: {}, renderer: {}, documentEpoch: 1, contextGeneration: 1 };
  const resources = new Set<string>();
  let live: DisplayedTransientFrameV1 | null = null;
  let resolveFrame!: (frame: DisplayedTransientFrameV1 | null) => void;
  let cleared = 0;
  const ports: CreativeCanvasHostDependenciesV1 = {
    ownerToken: 'owner', readEnvironment: () => environment,
    captureSourceResources: () => ({}), sourceResourcesAreCurrent: () => true,
    resourceAbsent: id => !resources.has(id), liveFrame: () => live,
    preservationIsCurrent: () => true,
    presentation: { visualLabel: 'Preview', announceShown: 'Preview', announceCleared: 'Preview' },
    onRecovery: vi.fn(),
    previewTransientDocument: request => {
      if (request.kind === 'show') return { code: 'shown', leaseToken: 'lease' };
      cleared++; resources.clear(); live = null;
      return { code: 'cleared' };
    },
    previewTransientResources: request => {
      if ('kind' in request) return { code: 'released' };
      request.resources.forEach(resource => resources.add(resource.layerId));
      return { code: 'installed', installedLayerIds: [...resources] };
    },
    awaitDisplayedTransientFrame: () => new Promise(resolve => { resolveFrame = resolve; }),
  };
  const host = createCreativeSessionCanvasHostV1(ports);
  const head = host.captureSourceHead(document)!;
  const stop = new AbortController();
  const input: CreativeShowCandidateInputV1 = { head, candidateId: 'candidate', intentSequence: 1,
    previewDocument: { ...document, layers: [] }, affectedEffectNodeIds: [],
    resources: [{ kind: 'duplicate-raster', layerId: 'preview', sourceLayerId: 'source-layer' }],
    signal: stop.signal, preservationProof: { kind: 'creative-preservation-proof-v1', token: {} } };
  const present = () => {
    live = { lease: {}, ownerToken: 'owner', leaseToken: 'lease', frameSequence: 1,
      documentId: document.id, sourceRevision: document.revision, transientRenderRevision: -1 };
    resolveFrame(live);
  };
  return { document, history, host, head, input, stop, resources, present, cleared: () => cleared };
}

describe('creative canvas source and stop safety', () => {
  it('removes the preview if the source changes while presentation is pending', async () => {
    const f = fixture();
    const pending = f.host.showCandidate(f.input);
    expect(f.resources.has('preview')).toBe(true);
    f.document.name = 'Edited while waiting';
    f.present();
    expect(await pending).toBeNull();
    expect(f.resources.size).toBe(0);
    expect(f.cleared()).toBe(1);
    expect(f.host.sourceHeadIsCurrent(f.head)).toBe(false);
    expect(f.document.name).toBe('Edited while waiting');
  });

  it('Stop after presentation clears the preview and prevents Keep authority', async () => {
    const f = fixture();
    const pending = f.host.showCandidate(f.input); f.present();
    const frame = (await pending)!;
    expect(f.host.displayedCandidateIsCurrent(frame, f.head, 'candidate', 1)).toBe(true);
    f.stop.abort();
    expect(f.resources.size).toBe(0);
    expect(f.cleared()).toBe(1);
    expect(f.host.releaseForKeep(frame, f.head, 'candidate', 1)).toBeNull();
    expect(f.host.recoveryRequired()).toBe(false);
    expect(f.document.name).toBe('Source');
  });

  it('source mutation after release revokes the one-use Keep capability', async () => {
    const f = fixture();
    const pending = f.host.showCandidate(f.input); f.present();
    const frame = (await pending)!;
    const release = f.host.releaseForKeep(frame, f.head, 'candidate', 1);
    expect(release).not.toBeNull();
    f.document.name = 'Edited after release';
    expect(f.host.consumeKeepRelease(release!, f.head, 'candidate', 1)).toBe(false);
    expect(f.host.consumeKeepRelease(release!, f.head, 'candidate', 1)).toBe(false);
    expect(f.resources.size).toBe(0);
    expect(f.document.name).toBe('Edited after release');
  });
});


describe('creative regional correction workflow', () => {
  it('derives and proves a regional light adjustment and its temperature refinement', async () => {
    const document = createDocument({ id: 'regional-source', name: 'Photo', width: 4, height: 4,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 4 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(document);
    const history = useEditorStore.getState().history;
    const resources = new Set<string>();
    const installed: { kind: string; layerId: string }[] = [];
    const shown: Document[] = [];
    let live: DisplayedTransientFrameV1 | null = null;
    let sequence = 0;
    let onCleared: (() => void) | undefined;
    const snapshot = (): RawTextureSnapshot => ({ version: 1, role: 'resource-color', width: 4, height: 4,
      origin: 'webgl-lower-left', storage: 'rgba16f-float32', data: Float32Array.from({ length: 64 }, (_, i) => i % 4 === 3 ? 1 : .25) });
    const renderer = { resources: { getTexture: () => ({}) }, deepColorReadbackSupported: () => true,
      captureCreativeNativeSnapshot: snapshot, captureLayerResourceWitness: () => ({}), layerResourceWitnessMatches: () => true,
      captureDocumentResourceWitness: () => ({}), documentResourceWitnessMatches: () => true,
      layerResourceAbsent: (id: string) => !resources.has(id), invalidate: () => undefined } as unknown as Compositor;
    const environment = { document, history, renderer, bridge: {} as LayerResourceBridge, documentEpoch: 1, contextGeneration: 1 };
    const ports: CreativeCanvasSessionDependenciesV1 = {
      readEnvironment: () => environment, sourceResourceEnvironmentIsCurrent: () => true,
      subscribeRuntimeInvalidation: () => () => undefined,
      previewTransientDocument: request => {
        if (request.kind === 'show') {
          shown.push(request.previewDocument);
          const leaseToken = `regional-lease-${++sequence}`;
          live = { ownerToken: request.ownerToken, leaseToken, lease: {}, frameSequence: sequence,
            documentId: document.id, sourceRevision: document.revision, transientRenderRevision: -sequence };
          onCleared = () => request.onCleared?.('owner-cleared');
          return { code: 'shown', leaseToken };
        }
        resources.clear(); live = null; onCleared?.(); return { code: 'cleared' };
      },
      previewTransientResources: request => {
        if ('kind' in request) { resources.clear(); return { code: 'released' }; }
        request.resources.forEach(resource => { installed.push({ kind: resource.kind, layerId: resource.layerId }); resources.add(resource.layerId); });
        return { code: 'installed', installedLayerIds: [...resources] };
      },
      awaitDisplayedTransientFrame: async () => live, liveFrame: () => live,
      requestRegion: async () => [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 4 }, { x: 0, y: 4 }],
      previewRegion: () => undefined, markDirty: () => undefined,
    };
    const controller = await createCreativeCanvasSessionV1(ports, { expectedDocument: document, initialText: 'Make this feel like a summer evening' });
    expect(controller).not.toBeNull();
    if (!controller) throw new Error('session creation failed');
    try {
      expect(await controller.dispatch({ type: 'submit-initial', text: 'Make this feel like a summer evening' })).toBe(true);
      expect(await controller.dispatch({ type: 'request-region', binding: controller.getView().displayedBinding! })).toBe(true);
      expect(await controller.dispatch({ type: 'accept-region', binding: controller.getView().displayedBinding! })).toBe(true);
      expect(await controller.dispatch({ type: 'change-light-balance', binding: controller.getView().displayedBinding!, balanceMillistops: 200, liftMillistops: 100 })).toBe(true);
      const light = shown.at(-1)!;
      const lightCandidate = controller.getContext().candidate!;
      expect(light.layers.map(layer => layer.effects[1]?.params.exposure)).toEqual([-.1, .3]);
      expect(installed.slice(-2).map(resource => resource.kind)).toEqual(['duplicate-raster', 'mask']);
      expect(installed.at(-1)!.layerId).toBe(installed.at(-2)!.layerId);
      expect(controller.getView().preservationStatus).toBe('proven');
      expect(await controller.dispatch({ type: 'less', binding: controller.getView().displayedBinding! })).toBe(true);
      const refined = shown.at(-1)!;
      expect(refined).not.toBe(light);
      expect(refined.layers.map(layer => layer.effects)).not.toEqual(light.layers.map(layer => layer.effects));
      const refinedCandidate = controller.getContext().candidate!;
      expect(refinedCandidate.ownership.correctionLayerId).toBe(lightCandidate.ownership.correctionLayerId);
      expect(refinedCandidate.ownership.regionAcceptanceId).toBe(lightCandidate.ownership.regionAcceptanceId);
      expect(refinedCandidate.identity.parentCandidateId).toBe(lightCandidate.identity.candidateId);
      expect(refined.layers.map(layer => layer.effects[1]?.params.exposure)).toEqual([-.1, .3]);
      expect(controller.getView().preservationStatus).toBe('proven');
      expect(controller.getContext().retainedCandidates).toHaveLength(3);
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history).toBe(history);
    } finally {
      controller.dispose();
      useEditorStore.getState().setDocument(null);
    }
    expect(resources.size).toBe(0);
  });
});
