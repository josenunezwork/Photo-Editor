import { COLOR_NEUTRAL, COLOR_FIELDS } from './colorTreatments';
import { startModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';

/** Regional finishing effects preserve every channel outside the reviewed mask. */
type Case = Readonly<{ label: string; operation: CreativeAssignmentOperationValueV1; grey?: true; unchanged?: true }>;
const CASES: readonly Case[] = [
  { label: 'colour neutral', operation: { kind: 'color-range', ...COLOR_NEUTRAL }, unchanged: true },
  { label: 'blues richer', operation: { kind: 'color-range', ...COLOR_NEUTRAL, bluesSaturationPermille: 250 } },
  { label: 'colour lower limits', operation: { kind: 'color-range', ...COLOR_NEUTRAL, ...Object.fromEntries(COLOR_FIELDS.map(field => [field, -1000])) } },
  { label: 'colour upper limits', operation: { kind: 'color-range', ...COLOR_NEUTRAL, ...Object.fromEntries(COLOR_FIELDS.map(field => [field, 1000])) } },
  { label: 'teal orange', operation: { kind: 'split-tone', splitTonePermille: 400 } },
  { label: 'orange shadows', operation: { kind: 'split-tone', splitTonePermille: -400 } },
  { label: 'split neutral', operation: { kind: 'split-tone', splitTonePermille: 0 }, unchanged: true },
  { label: 'split lower limit', operation: { kind: 'split-tone', splitTonePermille: -1000 } },
  { label: 'split upper limit', operation: { kind: 'split-tone', splitTonePermille: 1000 } },
  { label: 'tone neutral', operation: { kind: 'shadows-highlights', shadowsPermille: 0, highlightsPermille: 0 }, unchanged: true },
  { label: 'shadows lifted', operation: { kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: 0 } },
  { label: 'highlights recovered', operation: { kind: 'shadows-highlights', shadowsPermille: 0, highlightsPermille: -350 } },
  { label: 'hdr', operation: { kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: -350 } },
  { label: 'tone extremes', operation: { kind: 'shadows-highlights', shadowsPermille: -1000, highlightsPermille: 1000 } },
  { label: 'invert off', operation: { kind: 'invert', enabled: false }, unchanged: true },
  { label: 'invert', operation: { kind: 'invert' } },
  { label: 'grain', operation: { kind: 'film-grain', grainPermille: 200 } },
  { label: 'sepia', operation: { kind: 'sepia', sepiaPermille: 700 } },
  { label: 'glow', operation: { kind: 'glow', glowPermille: 500 } },
];

describe('ADR 0102: native regional finishing effects', () => {
  it.each([false, true].flatMap(fallback => [24, 2000].map(width => ({ fallback, width }))))('drafts, proves, keeps and undoes the mask exactly ($width pixels wide, RGBA8=$fallback)', async config => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const results = await page.evaluate(async ({ fallback, cases, dimensions }) => {
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const store = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
        const native = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerCandidateAdapter.ts")') as typeof import('@/ui/canvas/agent/creativePartnerCandidateAdapter');
        const compiler = await (0, eval)('import("/src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts")') as typeof import('./ownedGraphCompiler');
        const canonical = await (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentCanonical.ts")') as typeof import('./assignmentCanonical');
        const maskDigest = await (0, eval)('import("/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts")') as typeof import('@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan');
        const mapping = await (0, eval)('import("/src/lib/automation/agent/creativePartner/treatmentMapping.ts")') as typeof import('./treatmentMapping');
        const units = await (0, eval)('import("/src/lib/automation/agent/creativePartner/documentUnits.ts")') as typeof import('./documentUnits');
        const registry = await (0, eval)('import("/src/engine/ops/registry.ts")') as typeof import('@/engine/ops/registry');
        const width = dimensions.width; // Only the long edge sets the document-unit scale (max(width, height) / 1500), so a 2000 x 100 strip proves the same scaling as 2000 x 1500 on 15x fewer pixels.
        const height = width === 24 ? 16 : 100;
        const source = docs.createDocument({ id: 'cp-native-ranges', name: 'Native ranges', width, height,
          layers: [layers.createRasterLayer({ id: 'base', name: 'Base', width, height })], activeLayerId: 'base' });
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; document.body.appendChild(canvas);
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const extension = gl.getExtension.bind(gl);
        if (fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
        const renderer = new engine.Compositor(canvas);
        // A saturated, varied 8-bit photo: every channel differs, so grey and colour are told apart.
        const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : (i % 4 === 0 ? 40 : i % 4 === 1 ? 120 : 200) + ((i * 37) % 53) - 26);
        renderer.uploadPixelsToLayer('base', width, height, pixels);
        const bridge = { copyLayerChecked: (from: string, to: string) => renderer.copyLayerTexture(from, to),
          createMask: (layer: import('@/model/Layer').Layer, fill: number) => renderer.createMask(layer, fill),
          uploadMask: (id: string, w: number, h: number, data: Float32Array) => renderer.resources.uploadMaskData(id, w, h, data),
          readMaskPixels: (layer: import('@/model/Layer').Layer) => renderer.readMaskPixelsSrgb(layer),
          disposeLayer: (id: string) => renderer.disposeLayerResource(id) } as unknown as import('@/state/editorStore').LayerResourceBridge;
        const read = () => { renderer.invalidate(); return Uint8Array.from(renderer.readCompositePixelsSrgb(store.useEditorStore.getState().document!).data); };
        const out: Array<Record<string, unknown>> = [];
        for (const item of cases) {
          const tonePixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : Math.floor(i / (width * 4)) < height / 2 ? 245 - i % 4 * 4 : 20 + i % 4 * 3);
          renderer.uploadPixelsToLayer('base', width, height, item.operation.kind === 'shadows-highlights' ? tonePixels : pixels);
          store.useEditorStore.getState().setDocument(source);
          const historyBefore = store.useEditorStore.getState().history.undoStack.length;
          let preview: import('@/model/Document').Document | null = null;
          let liveFrame: import('@/ui/canvas/agent/agentDisplayedTransientFrameInspection').DisplayedTransientFrameV1 | null = null;
          let clearCallback: (() => void) | null = null;
          let sequence = 0; let token = '';
          const temporary = new Set<string>();
          const adapter = await native.createCreativePartnerCandidateAdapterV1({ expectedDocument: source, nativeStrategy: 'masked-adjustment-v1', compiler: compiler.CREATIVE_ASSIGNMENT_COMPILER_V1,
            ownerToken: 'native-ranges', presentation: { visualLabel: 'Native ranges', announceShown: 'Shown', announceCleared: 'Cleared' },
            readEnvironment: () => { const s = store.useEditorStore.getState(); return s.document ? { document: s.document, history: s.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
            liveFrame: () => liveFrame, markDirty: () => undefined, onRecovery: () => undefined,
            previewTransientDocument(request) {
              if (request.kind === 'show') { preview = request.previewDocument; token = `lease-${++sequence}`;
                clearCallback = () => request.onCleared?.('owner-cleared'); return { code: 'shown', leaseToken: token }; }
              if (request.leaseToken !== token) return { code: 'stale' };
              for (const id of temporary) renderer.disposeLayerResource(id); temporary.clear();
              preview = null; liveFrame = null; const callback = clearCallback; clearCallback = null; callback?.(); return { code: 'cleared' };
            },
            previewTransientResources(request) {
              if ('kind' in request) return { code: 'released' };
              const installedLayerIds: string[] = [];
              for (const resource of request.resources) {
                const layer = preview?.layers.find(value => value.id === resource.layerId);
                if (!layer || resource.kind === 'duplicate-raster') return { code: 'unavailable' };
                if (renderer.layerResourceAbsent(resource.layerId)) renderer.createMask(layer, 0);
                renderer.resources.uploadMaskData(resource.layerId, resource.width, resource.height, resource.data);
                temporary.add(resource.layerId); installedLayerIds.push(resource.layerId);
              }
              return { code: 'installed', installedLayerIds };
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
          if (!adapter) throw new Error(`${item.label}: native source admission refused`);
          const sourcePixels = read();
          let attempt: import('./assignmentTypes').CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: 1,
            workEpoch: 1, attemptId: `attempt-${item.label.replace(/[^a-z0-9]+/giu, '-')}`, source: adapter.getSource(), parentBranchId: null, origin: 'local' };
          const baseGraph: import('./assignmentTypes').CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: adapter.getSource().sourceDigest,
            operations: [{ kind: 'exposure', exposureMilliEv: 0, instanceId: 'base-exposure', scope: { kind: 'whole-photo' } }], regions: [], protection: null };
          const baseDraft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: 'assignment', branchId: 'base', parentBranchId: null, intentRevision: 1, graph: baseGraph });
          if (!baseDraft) throw new Error('Invalid base');
          const base = await adapter.native.prepare(attempt, baseDraft, new AbortController().signal);
          if (base.code !== 'draft-ready') throw new Error(`Base refused: ${base.reason}`);
          const alpha8 = Uint8Array.from({ length: width * height }, (_, i) => i % width < width / 2 ? 0 : i % 3 ? 255 : 128);
          const adopted = await adapter.adoptRegion({ frame: base.frame, alpha8, region: {
            regionId: 'region', acceptanceId: 'accepted', source: attempt.source, referenceBranchId: base.draft.branchId,
            referenceFrameId: base.frame.frameId, width, height, mapping: 'identity-v1', maskGeneration: 1,
            maskDigest: maskDigest.reviewedSelectionAlpha8DigestV1(width, height, alpha8)!, provenance: 'drawn', polarity: 'edit-inside',
          } }, new AbortController().signal);
          if (adopted.code !== 'accepted') throw new Error(`Mask refused: ${adopted.reason}`);
          attempt = { ...attempt, intentRevision: 2, workEpoch: 2, attemptId: `${attempt.attemptId}-region`, parentBranchId: base.draft.branchId };
          const graph: import('./assignmentTypes').CreativeAssignmentGraphV1 = { ...baseGraph,
            operations: [...baseGraph.operations, { ...item.operation, instanceId: 'ask', scope: { kind: 'region', regionId: 'region' } }], regions: [adopted.region] };
          const draft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: 'assignment', branchId: 'branch-1', parentBranchId: base.draft.branchId, intentRevision: 2, graph });
          if (!draft) throw new Error(`${item.label}: draft refused`);
          const prepared = await adapter.native.prepare(attempt, draft, new AbortController().signal);
          if (prepared.code !== 'draft-ready') { out.push({ label: item.label, prepared: prepared.reason }); adapter.dispose(); continue; }
          const draftOperations = preview ? JSON.stringify((preview as import('@/model/Document').Document).layers.flatMap(layer => layer.effects.map(({ type, enabled, params }) => ({ type, enabled, params })))) : null;
          const draftHistoryUnchanged = store.useEditorStore.getState().history.undoStack.length === historyBefore;
          const review = adapter.preparePublicationReview(attempt, prepared.draft.branchId);
          if ('code' in review) { out.push({ label: item.label, prepared: 'draft-ready', review: review.reason }); adapter.dispose(); continue; }
          const kept = await adapter.keep(review);
          if (kept.code !== 'committed') throw new Error(JSON.stringify(kept));
          const historyAfterKeep = store.useEditorStore.getState().history.undoStack.length;
          const keptPixels = read();
          const complementExact = keptPixels.every((value, index) => alpha8[Math.floor(index / 4)] !== 0 || value === sourcePixels[index]);
          const alphaExact = keptPixels.every((value, index) => index % 4 !== 3 || value === sourcePixels[index]);
          const effects = store.useEditorStore.getState().document!.layers[1]!.effects.map(node => ({ type: node.type, params: node.params, enabled: node.enabled, opacity: node.opacity ?? 1 }));
          const expected = mapping.mapCreativeAssignmentTreatmentV1(item.operation, 'expected');
          if (expected) {
            units.scaleCreativeAssignmentNodeV1(expected, Math.max(width, height) / 1500);
            expected.params = registry.withNewOpVersionedParams(expected.type, expected.params);
          }
          const operationsMatch = draftOperations === JSON.stringify(store.useEditorStore.getState().document!.layers.flatMap(layer => layer.effects.map(({ type, enabled, params }) => ({ type, enabled, params }))));
          store.useEditorStore.getState().undo();
          const undonePixels = read();
          const undoneEffects = store.useEditorStore.getState().document!.layers[0]!.effects.length;
          let greyError = 0;
          for (let index = 0; index < keptPixels.length; index += 4) {
            greyError = Math.max(greyError, Math.abs(keptPixels[index]! - keptPixels[index + 1]!), Math.abs(keptPixels[index + 1]! - keptPixels[index + 2]!));
          }
          out.push({ label: item.label, prepared: prepared.code, frameQuality: prepared.frame.quality,
            proven: prepared.evidence.length > 0 && prepared.evidence.every(evidence => evidence.channel === 'mechanical' && evidence.status === 'proven' && evidence.binding.frameId === prepared.frame.frameId),
            complementExact, alphaExact, kept: kept.code, commands: historyAfterKeep - historyBefore,
            effects, expected: expected ? { type: expected.type, params: expected.params, enabled: expected.enabled, opacity: 1 } : null,
            draftHistoryUnchanged,
            operationsMatch,
            changed: keptPixels.some((value, index) => value !== sourcePixels[index]),
            undoneExact: undonePixels.every((value, index) => value === sourcePixels[index]), undoneEffects, greyError });
          adapter.dispose();
        }
        return out;
      }, { fallback: config.fallback, cases: CASES, dimensions: config });
      expect(results.map(item => item.label)).toEqual(CASES.map(item => item.label));
      for (const [index, result] of results.entries()) {
        expect(result, result.label as string).toMatchObject({ prepared: 'draft-ready', frameQuality: 'exact', proven: true, kept: 'committed', commands: 1,
          complementExact: true, alphaExact: true, draftHistoryUnchanged: true, operationsMatch: true, changed: !CASES[index]!.unchanged, undoneExact: true, undoneEffects: 0 });
        expect(result.effects, result.label as string).toEqual([result.expected]);
        if (CASES[index]!.grey) expect(result.greyError, result.label as string).toBeLessThanOrEqual(1);
      }
    } finally { await close(); }
  }, 300_000);
});
