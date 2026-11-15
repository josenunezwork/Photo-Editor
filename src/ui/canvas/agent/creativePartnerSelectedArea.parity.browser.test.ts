import { describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

describe('accepted selection draft preservation', () => {
  it('moves warmth once through the coordinator, preserves outside pixels after deselect, and waits for Keep', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const result = await page.evaluate(async () => {
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const store = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
        const native = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerCandidateAdapter.ts")') as typeof import('./creativePartnerCandidateAdapter');
        const compiler = await (0, eval)('import("/src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts")') as typeof import('@/lib/automation/agent/creativePartner/ownedGraphCompiler');
        const canonical = await (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentCanonical.ts")') as typeof import('@/lib/automation/agent/creativePartner/assignmentCanonical');
        const maskDigest = await (0, eval)('import("/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts")') as typeof import('@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan');
        const width = 48; const height = 32;
        const source = docs.createDocument({ id: 'cp-native-photo', name: 'Native photo', width, height,
          layers: [layers.createRasterLayer({ id: 'base', name: 'Base', width, height })], activeLayerId: 'base' });
        source.selection = { id: 'area', width, height, feather: 0, bounds: { x: 0, y: 0, w: width / 2, h: height },
          data: Float32Array.from({ length: width * height }, (_, index) => index % width < width / 2 ? 1 : 0) };
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; document.body.appendChild(canvas);
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');

        const renderer = new engine.Compositor(canvas);
        const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : 23 + (i * 29) % 195);
        renderer.uploadPixelsToLayer('base', width, height, pixels);
        store.useEditorStore.getState().setDocument(source);
        const bridge = { copyLayerChecked: (from: string, to: string) => renderer.copyLayerTexture(from, to),
          createMask: (layer: import('@/model/Layer').Layer, fill: number) => renderer.createMask(layer, fill),
          uploadMask: (id: string, w: number, h: number, data: Float32Array) => renderer.resources.uploadMaskData(id, w, h, data),
          installLayerMaskCheckedAsync: (layer: import('@/model/Layer').Layer, w: number, h: number, alpha8: Uint8Array, options?: { signal?: AbortSignal }) =>
            renderer.installLayerMaskCheckedAsync(layer, w, h, alpha8, options),
          readMaskPixels: (layer: import('@/model/Layer').Layer) => renderer.readMaskPixelsSrgb(layer),
          disposeLayer: (id: string) => renderer.disposeLayerResource(id) } as unknown as import('@/state/editorStore').LayerResourceBridge;
        let preview: import('@/model/Document').Document | null = null;
        let clearCallback: (() => void) | null = null;
        let liveFrame: import('./agentDisplayedTransientFrameInspection').DisplayedTransientFrameV1 | null = null;
        let sequence = 0; let token = '';
        const temporary = new Set<string>(); const recoveries: string[] = [];
        const adapter = await native.createCreativePartnerCandidateAdapterV1({ expectedDocument: source, nativeStrategy: 'masked-adjustment-v1', compiler: compiler.CREATIVE_ASSIGNMENT_COMPILER_V1,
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
              if (resource.kind === 'duplicate-raster') throw new Error('Masked backend unexpectedly duplicated a raster carrier');
              if (renderer.layerResourceAbsent(resource.layerId)) {
                const layer = preview?.layers.find(value => value.id === resource.layerId);
                if (!layer) return { code: 'unavailable' }; renderer.createMask(layer, 0);
              }
              renderer.resources.uploadMaskData(resource.layerId, resource.width, resource.height, resource.data);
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
        const coordinator = await (0, eval)('import("/src/automationRuntime/creativePartner/assignmentCoordinator.ts")') as typeof import('@/automationRuntime/creativePartner/assignmentCoordinator');
        const grammar = await (0, eval)('import("/src/lib/automation/agent/creativePartner/intentCompiler.ts")') as typeof import('@/lib/automation/agent/creativePartner/intentCompiler');
        const fixtures = await (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentFixtures.ts")') as typeof import('@/lib/automation/agent/creativePartner/assignmentFixtures');
        let renderedAttempt: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentAttemptV1 | null = null;
        let rendered: import('@/lib/automation/agent/creativePartner/assignmentPorts').CreativeAssignmentNativeResultV1 | null = null;
        const controller = coordinator.createCreativeAssignmentCoordinatorV1({ sessionId: 'session', assignmentId: 'assignment',
          source: adapter.getSource(), graph: { version: 'creative-assignment-graph-v1', sourceDigest: adapter.getSource().sourceDigest,
            operations: [], regions: [], protection: null },
          coverage: { getSnapshot: () => fixtures.creativeAssignmentViewFixtureV1().allowance,
            admit: () => ({ code: 'admitted' }), revoke: () => undefined, continue: () => ({ code: 'covered' }) },
          stages: { observe: async request => ({ code: 'observed', source: request.attempt.source }),
            interpret: async request => grammar.interpretCreativeAssignmentLocallyV1(request),
            propose: async request => {
              const draft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId,
                branchId: request.attempt.attemptId, parentBranchId: request.attempt.parentBranchId,
                intentRevision: request.attempt.intentRevision, graph: request.graph });
              return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
            },
            render: async (request, signal) => { renderedAttempt = request.attempt; rendered = await adapter.native.prepare(request.attempt, request.draft, signal); return rendered; },
            evaluate: async request => ({ code: 'evaluated', evaluation: { disposition: 'present', branchId: request.draft.branchId,
              clauseIds: [], evidence: request.evidence } }), dismissPreview: () => adapter.native.dismissPreview(),
            release: attempt => adapter.native.release(attempt),
          },
        });
        const settle = (revision: number) => new Promise<void>((resolve, reject) => {
          const check = () => {
            const view = controller.client.getView();
            if (view.refusal) { clearTimeout(timer); unsubscribe(); reject(new Error(view.refusal)); }
            else if (view.currentDraft?.intentRevision === revision && view.execution === 'idle') { clearTimeout(timer); unsubscribe(); resolve(); }
          };
          const timer = setTimeout(() => { unsubscribe(); reject(new Error('Draft did not settle')); }, 10000);
          const unsubscribe = controller.client.subscribe(check); check();
        });
        const submit = async (revision: number) => {
          const result = controller.client.dispatch({ type: 'submit', text: 'Make it warmer', context: controller.client.getView().inputContext });
          if (result.code !== 'accepted') throw new Error('Submit refused'); await settle(revision);
        };
        renderer.invalidate(); const original = renderer.readCompositePixelsSrgb(source).data.slice();
        await submit(1);
        const first = rendered as unknown as Extract<import('@/lib/automation/agent/creativePartner/assignmentPorts').CreativeAssignmentNativeResultV1, { code: 'draft-ready' }>;
        const alpha8 = Uint8Array.from(source.selection!.data, value => value * 255);
        const accepted = await adapter.adoptRegion({ frame: first.frame, alpha8,
          region: { regionId: 'area', acceptanceId: 'accepted-area', source: first.frame.attempt.source,
            referenceBranchId: first.draft.branchId, referenceFrameId: first.frame.frameId, width, height, mapping: 'identity-v1',
            maskGeneration: 1, maskDigest: maskDigest.reviewedSelectionAlpha8DigestV1(width, height, alpha8)!, provenance: 'drawn', polarity: 'edit-inside' },
        }, new AbortController().signal);
        if (accepted.code !== 'accepted') throw new Error(`Adoption: ${accepted.reason}`);
        controller.host.notify({ type: 'region-review-started', decisionId: 'area-choice', frame: first.frame });
        const moved = controller.client.dispatch({ type: 'accept-region', region: accepted.region, context: controller.client.getView().inputContext! });
        if (moved.code !== 'accepted') throw new Error('Area refused'); await settle(2);
        await submit(3);
        const final = rendered as unknown as Extract<import('@/lib/automation/agent/creativePartner/assignmentPorts').CreativeAssignmentNativeResultV1, { code: 'draft-ready' }>;
        const operations = controller.client.getView().currentDraft!.graph.operations;
        if (!preview) throw new Error('No preview');
        const historyBeforeKeep = store.useEditorStore.getState().history.undoStack.length;
        const review = adapter.preparePublicationReview(renderedAttempt!, final.draft.branchId);
        if ('code' in review) throw new Error(`Review: ${review.reason}`);
        const kept = await adapter.keep(review);
        const historyAfterKeep = store.useEditorStore.getState().history.undoStack.length;
        renderer.invalidate(); const withoutSelection = renderer.readCompositePixelsSrgb({ ...store.useEditorStore.getState().document!, selection: null }).data;
        let outsideError = 0; let insideChanged = 0;
        for (let i = 0; i < original.length; i++) {
          if (Math.floor(i / 4) % width >= width / 2) outsideError = Math.max(outsideError, Math.abs(withoutSelection[i]! - original[i]!));
          else if (withoutSelection[i] !== original[i]) insideChanged++;
        }
        store.useEditorStore.getState().undo();
        renderer.invalidate(); const undone = renderer.readCompositePixelsSrgb(store.useEditorStore.getState().document!).data;
        const undoExact = original.every((value, index) => value === undone[index]);
        controller.host.dispose(); adapter.dispose(); renderer.dispose();
        return { operations, outsideError, insideChanged, historyBeforeKeep, kept: kept.code, historyAfterKeep, undoExact };
      });
      expect(result.operations).toHaveLength(1);
      expect(result.operations[0]).toMatchObject({ kind: 'temperature', scope: { kind: 'region', regionId: 'area' } });
      expect(result.outsideError).toBe(0); expect(result.insideChanged).toBeGreaterThan(0);
      expect(result.historyBeforeKeep).toBe(0); expect(result.kept).toBe('committed'); expect(result.historyAfterKeep).toBe(1);
      expect(result.undoExact).toBe(true);
    } finally { await close(); }
  }, 120000);
});
