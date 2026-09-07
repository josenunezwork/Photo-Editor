import { chromium } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

/** Native adapter qualification. The mounted Canvas/Ask handoff is a separate CP19 browser gate. */
describe('Creative Partner native candidate, proof and history', () => {
  it.each([false, true])('keeps regional/global successors with actual native proof and replays after close (RGBA8=%s)', async (forceRgba8) => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const result = await page.evaluate(async fallback => {
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const store = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
        const native = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerCandidateAdapter.ts")') as typeof import('./creativePartnerCandidateAdapter');
        const compiler = await (0, eval)('import("/src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts")') as typeof import('@/lib/automation/agent/creativePartner/ownedGraphCompiler');
        const canonical = await (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentCanonical.ts")') as typeof import('@/lib/automation/agent/creativePartner/assignmentCanonical');
        const maskDigest = await (0, eval)('import("/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts")') as typeof import('@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan');
        const width = 9; const height = 5;
        const source = docs.createDocument({ id: 'cp-native-photo', name: 'Native photo', width, height,
          layers: [layers.createRasterLayer({ id: 'base', name: 'Base', width, height })], activeLayerId: 'base' });
        const sourceModel = JSON.stringify(source);
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; document.body.appendChild(canvas);
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const extension = gl.getExtension.bind(gl);
        if (fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
        const renderer = new engine.Compositor(canvas);
        const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : 23 + (i * 29) % 195);
        renderer.uploadPixelsToLayer('base', width, height, pixels);
        store.useEditorStore.getState().setDocument(source);
        const bridge = { copyLayerChecked: (from: string, to: string) => renderer.copyLayerTexture(from, to),
          createMask: (layer: import('@/model/Layer').Layer, fill: number) => renderer.createMask(layer, fill),
          uploadMask: (id: string, w: number, h: number, data: Float32Array) => renderer.resources.uploadMaskData(id, w, h, data),
          readMaskPixels: (layer: import('@/model/Layer').Layer) => renderer.readMaskPixelsSrgb(layer),
          disposeLayer: (id: string) => renderer.disposeLayerResource(id) } as unknown as import('@/state/editorStore').LayerResourceBridge;
        let preview: import('@/model/Document').Document | null = null;
        let clearCallback: (() => void) | null = null;
        let liveFrame: import('./agentDisplayedTransientFrameInspection').DisplayedTransientFrameV1 | null = null;
        let sequence = 0; let token = '';
        const temporary = new Set<string>(); const recoveries: string[] = [];
        const adapter = await native.createCreativePartnerCandidateAdapterV1({ expectedDocument: source, compiler: compiler.CREATIVE_ASSIGNMENT_COMPILER_V1,
          ownerToken: 'native-test', presentation: { visualLabel: 'Native test', announceShown: 'Shown', announceCleared: 'Cleared' },
          readEnvironment: () => { const s = store.useEditorStore.getState(); return s.document ? { document: s.document, history: s.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
          liveFrame: () => liveFrame, markDirty: () => undefined, onRecovery: () => recoveries.push('recovery'),
          previewTransientDocument(request) {
            if (request.kind === 'show') { preview = request.previewDocument; token = `lease-${++sequence}`;
              clearCallback = () => request.onCleared?.('owner-cleared'); return { code: 'shown', leaseToken: token }; }
            if (request.leaseToken !== token) return { code: 'stale' };
            for (const id of temporary) renderer.disposeLayerResource(id); temporary.clear(); preview = null; liveFrame = null;
            const callback = clearCallback; clearCallback = null; callback?.(); return { code: 'cleared' };
          },
          previewTransientResources(request) {
            if ('kind' in request) return { code: 'released' };
            for (const resource of request.resources) {
              temporary.add(resource.layerId);
              if (resource.kind === 'duplicate-raster') { if (!renderer.copyLayerTexture(resource.sourceLayerId, resource.layerId)) return { code: 'unavailable' }; }
              else renderer.resources.uploadMaskData(resource.layerId, resource.width, resource.height, resource.data);
            }
            return { code: 'installed', installedLayerIds: [...temporary] };
          },
          async awaitDisplayedTransientFrame(ownerToken, leaseToken) {
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
            if (!preview || leaseToken !== token) return null;
            renderer.invalidate(); renderer.render(preview, { zoom: 1, panX: 0, panY: 0 }, { width, height, dpr: 1 });
            liveFrame = Object.freeze({ lease: Object.freeze({}), ownerToken, leaseToken, frameSequence: sequence, documentId: source.id,
              sourceRevision: store.useEditorStore.getState().document!.revision, transientRenderRevision: -sequence - 1 });
            return liveFrame;
          },
        });
        if (!adapter) throw new Error('Native source admission refused');
        const originalDigest = adapter.getSource().sourceDigest;
        let revision = 0;
        let parentBranchId: string | null = null;
        const request = async (temperature: number, region: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1 | null) => {
          const n = ++revision;
          const graph: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: originalDigest,
            operations: [{ instanceId: 'global-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 },
              { instanceId: 'global-temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: temperature, tintPermille: 0 },
              ...(region ? [{ instanceId: 'local-temperature', scope: { kind: 'region' as const, regionId: region.regionId }, kind: 'temperature' as const, temperaturePermille: -120, tintPermille: 0 }] : [])],
            regions: region ? [region] : [], protection: null };
          const attempt: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: n,
            workEpoch: n, attemptId: `attempt-${n}`, source: adapter.getSource(), parentBranchId, origin: 'local' };
          const draft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: 'assignment', branchId: `branch-${n}`, parentBranchId, intentRevision: n, graph });
          if (!draft) throw new Error('Draft refused');
          const result = await adapter.native.prepare(attempt, draft, new AbortController().signal);
          if (result.code !== 'draft-ready') throw new Error(`Preparation ${n}: ${result.reason}`);
          parentBranchId = result.draft.branchId; return { attempt, result };
        };
        const read = () => { renderer.invalidate(); return [...renderer.readCompositePixelsSrgb(store.useEditorStore.getState().document!).data]; };
        const sourcePixels = read();
        try {
          const global = await request(180, null);
          const forgedFrameAccepted = adapter.isFrameCurrent({ ...global.result.frame });
          const capture = await adapter.captureComparison(global.result.frame, new AbortController().signal, 0);
          if (capture.code !== 'captured' || !preview) throw new Error('Native comparison capture refused');
          const captureOracle = renderer.readCompositePixelsSrgb(preview).data;
          const captureMatches = capture.pixels.data.every((value, index) => {
            const row = Math.floor(index / (width * 4)); const channel = index % (width * 4);
            return value === captureOracle[(height - 1 - row) * width * 4 + channel];
          });
          const alpha8 = Uint8Array.from({ length: width * height }, (_, i) => [0, 255, 32, 170, 0, 85, 255][i % 7]!);
          const adopted = await adapter.adoptRegion({ frame: global.result.frame, alpha8,
            region: { regionId: 'region', acceptanceId: 'accepted-region', source: global.attempt.source, referenceBranchId: global.result.draft.branchId,
              referenceFrameId: global.result.frame.frameId, width, height, mapping: 'identity-v1', maskGeneration: 1,
              maskDigest: maskDigest.reviewedSelectionAlpha8DigestV1(width, height, alpha8)!, provenance: 'drawn', polarity: 'edit-inside' } }, new AbortController().signal);
          if (adopted.code !== 'accepted') throw new Error(`Adoption: ${adopted.reason}`);
          alpha8.fill(255); // Neither the native preview nor History may share these caller bytes.
          const first = await request(180, adopted.region);
          const review = adapter.preparePublicationReview(first.attempt, first.result.draft.branchId);
          if ('code' in review) throw new Error(`Review: ${review.reason}`);
          const forgedReview = await adapter.keep({ ...review });
          const firstKeep = await adapter.keep(review);
          if (firstKeep.code !== 'committed') throw new Error(`Keep1: ${firstKeep.code}`);
          const firstPixels = read();
          const firstIds = store.useEditorStore.getState().document!.layers.map(l => l.id);
          const second = await request(40, adopted.region);
          const secondReview = adapter.preparePublicationReview(second.attempt, second.result.draft.branchId);
          if ('code' in secondReview) throw new Error(`Review2: ${secondReview.reason}`);
          const secondKeep = await adapter.keep(secondReview);
          if (secondKeep.code !== 'committed') throw new Error(`Keep2: ${secondKeep.code}`);
          const secondPixels = read(); const secondIds = store.useEditorStore.getState().document!.layers.map(l => l.id);
          const repeated = await adapter.keep(secondReview);
          const count = store.useEditorStore.getState().history.undoStack.length;
          const counts = store.useEditorStore.getState().document!.layers.map(l => l.effects.length);
          adapter.dispose();
          store.useEditorStore.getState().undo(); const undoSecond = read();
          store.useEditorStore.getState().undo(); const undoFirst = read();
          const absent = renderer.layerResourceAbsent(firstIds[1]!);
          store.useEditorStore.getState().redo(); const redoFirst = read();
          store.useEditorStore.getState().redo(); const redoSecond = read();
          return { float: renderer.deepColorReadbackSupported(), sourceUnchanged: JSON.stringify(source) === sourceModel,
            sourcePixels, firstPixels, secondPixels, undoSecond, undoFirst, redoFirst, redoSecond, absent, firstIds, secondIds,
            count, counts, captureMatches, forgedFrameAccepted, forgedReview, repeated, evidenceKinds: second.result.evidence.map(e => e.channel === 'mechanical' ? e.kind : e.channel), recoveries };
        } finally { adapter.dispose(); store.useEditorStore.getState().setDocument(null); renderer.dispose(); }
      }, forceRgba8);
      expect(result.float).toBe(!forceRgba8); expect(result.sourceUnchanged).toBe(true);
      expect(result.captureMatches).toBe(true); expect(result.forgedFrameAccepted).toBe(false); expect(result.forgedReview.code).toBe('refused'); expect(result.repeated.code).toBe('refused');
      expect(result.count).toBe(2); expect(result.counts).toEqual([2, 3]); expect(result.firstIds).toEqual(result.secondIds);
      expect(result.evidenceKinds).toEqual(['whole-photo-exact', 'preserve-complement']);
      expect(result.firstPixels).not.toEqual(result.secondPixels); expect(result.undoSecond).toEqual(result.firstPixels);
      expect(result.undoFirst).toEqual(result.sourcePixels); expect(result.redoFirst).toEqual(result.firstPixels); expect(result.redoSecond).toEqual(result.secondPixels);
      expect(result.absent).toBe(true); expect(result.recoveries).toEqual([]);
    } finally { await browser.close(); await server.close(); }
  }, 60_000);
});
