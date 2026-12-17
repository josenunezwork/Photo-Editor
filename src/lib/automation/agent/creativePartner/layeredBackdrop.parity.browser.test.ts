import { COLOR_NEUTRAL } from './colorTreatments';
import { startModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';

/** Native S4 publication binds every baseline resource, native operation and one Keep command. */
const CASES: readonly { label: string; operation: CreativeAssignmentOperationValueV1 }[] = [
  { label: 'blues richer', operation: { kind: 'color-range', ...COLOR_NEUTRAL, bluesSaturationPermille: 250 } },
  { label: 'teal orange', operation: { kind: 'split-tone', splitTonePermille: 400 } },
  { label: 'tone', operation: { kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: -350 } },
  { label: 'invert', operation: { kind: 'invert' } },
  { label: 'glow', operation: { kind: 'glow', glowPermille: 500 } },
  { label: 'sepia', operation: { kind: 'sepia', sepiaPermille: 700 } },
  { label: 'grain', operation: { kind: 'film-grain', grainPermille: 200 } },
  { label: 'vignette', operation: { kind: 'vignette', vignettePermille: -350 } },
  { label: 'temperature', operation: { kind: 'temperature', temperaturePermille: 480, tintPermille: 0 } },
  { label: 'exposure', operation: { kind: 'exposure', exposureMilliEv: 500 } },
  { label: 'curves', operation: { kind: 'curves', blackPermille: 24, toePermille: -84, midPermille: -18, shoulderPermille: 24, whitePermille: -68 } },
  { label: 'contrast', operation: { kind: 'brightness-contrast', brightnessPermille: 100, contrastPermille: 100 } },
  { label: 'vibrance', operation: { kind: 'vibrance', vibrancePermille: 300, saturationPermille: 100 } },
  { label: 'clarity', operation: { kind: 'clarity', amountPermille: 300, radiusPixels: 3 } },
  { label: 'blur', operation: { kind: 'gaussian-blur', stdDevMilliPixels: 1500 } },
  { label: 'sharpen', operation: { kind: 'sharpen', stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 0 } },
];

describe('ADR 0100: layered backdrop native qualification', () => {
  it.each([false, true].flatMap(fallback => [
    { fallback, selected: false, width: 24, height: 16 },
    { fallback, selected: true, width: 24, height: 16 },
    { fallback, selected: false, width: 2000, height: 1500 },
  ]))('keeps exact baseline and native operations ($width x $height, RGBA8=$fallback, selection=$selected)', async config => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const results = await page.evaluate(async ({ fallback, cases, dimensions, selected }) => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const store = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
        const native = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerCandidateAdapter.ts")') as typeof import('@/ui/canvas/agent/creativePartnerCandidateAdapter');
        const compiler = await (0, eval)('import("/src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts")') as typeof import('./ownedGraphCompiler');
        const canonical = await (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentCanonical.ts")') as typeof import('./assignmentCanonical');
        const mapping = await (0, eval)('import("/src/lib/automation/agent/creativePartner/treatmentMapping.ts")') as typeof import('./treatmentMapping');
        const units = await (0, eval)('import("/src/lib/automation/agent/creativePartner/documentUnits.ts")') as typeof import('./documentUnits');
        const { width, height } = dimensions;
        const fixture = await (0, eval)('import("/src/lib/automation/agent/creativePartner/layeredBackdrop.testFixture.ts")') as typeof import('./layeredBackdrop.testFixture');
        const source = fixture.layeredBackdropFixture(width, height);
        if (selected) source.selection = { id: 'selection', width, height, data: Float32Array.from({ length: width * height }, (_, index) => index % width < width / 2 ? 1 : 0), bounds: { x: 0, y: 0, w: width / 2, h: height }, feather: 0 };
        const selection = source.selection;
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; document.body.appendChild(canvas);
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const extension = gl.getExtension.bind(gl);
        if (fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
        const renderer = new engine.Compositor(canvas);
        // Asymmetric channels reveal missing blend, mask or adjustment contributions.
        const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : (i % 4 === 0 ? 40 : i % 4 === 1 ? 120 : 200) + ((i * 37) % 53) - 26);
        for (const layer of source.layers.filter(layer => layer.type === 'raster')) {
          renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
          if (layer.hasMask) { renderer.createMask(layer, 1); renderer.resources.uploadMaskData(layer.id, width, height, Float32Array.from({ length: width * height }, (_, index) => index % 3 / 2)); }
        }
        const baseline = JSON.stringify(source.layers);
        const witnesses = source.layers.filter(layer => layer.type === 'raster').map(layer => renderer.captureLayerResourceWitness(layer.id, width, height)!);
        const core = await (0, eval)('import("/src/lib/automation/core/index.ts")') as typeof import('@/lib/automation/core');
        const raw = await (0, eval)('import("/src/engine/gl/rawTextureSnapshot.ts")') as typeof import('@/engine/gl/rawTextureSnapshot');
        const resourceBytes = () => Promise.all(source.layers.filter(layer => layer.type === 'raster').map(async layer => {
          const captured = renderer.captureCreativeNativeSnapshot(source, layer.id)!;
          const mask = layer.hasMask ? raw.captureRawTextureSnapshot(gl, renderer.resources.getMask(layer.id)!, 'resource-mask') : null;
          return Promise.all([captured, ...(mask ? [mask] : [])].map(snapshot =>
            core.sha256Bytes(new Uint8Array(snapshot.data.buffer, snapshot.data.byteOffset, snapshot.data.byteLength).slice())));
        }));
        const originalBytes = JSON.stringify(await resourceBytes());
        const bridge = { copyLayerChecked: (from: string, to: string) => renderer.copyLayerTexture(from, to),
          createMask: (layer: import('@/model/Layer').Layer, fill: number) => renderer.createMask(layer, fill),
          uploadMask: (id: string, w: number, h: number, data: Float32Array) => renderer.resources.uploadMaskData(id, w, h, data),
          readMaskPixels: (layer: import('@/model/Layer').Layer) => renderer.readMaskPixelsSrgb(layer),
          disposeLayer: (id: string) => renderer.disposeLayerResource(id) } as unknown as import('@/state/editorStore').LayerResourceBridge;
        const read = () => { renderer.invalidate(); return renderer.readCompositePixelsSrgb(store.useEditorStore.getState().document!).data.slice(); };
        const out: Array<Record<string, unknown>> = [];
        for (const item of cases) {
          store.useEditorStore.getState().setDocument(source);
          const historyBefore = store.useEditorStore.getState().history.undoStack.length;
          let preview: import('@/model/Document').Document | null = null;
          let liveFrame: import('@/ui/canvas/agent/agentDisplayedTransientFrameInspection').DisplayedTransientFrameV1 | null = null;
          let clearCallback: (() => void) | null = null;
          let sequence = 0; let token = '';
          const adapter = await native.createCreativePartnerCandidateAdapterV1({ expectedDocument: source, nativeStrategy: 'masked-adjustment-v1', compiler: compiler.CREATIVE_ASSIGNMENT_COMPILER_V1,
            ownerToken: 'native-ranges', presentation: { visualLabel: 'Native ranges', announceShown: 'Shown', announceCleared: 'Cleared' },
            readEnvironment: () => { const s = store.useEditorStore.getState(); return s.document ? { document: s.document, history: s.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
            liveFrame: () => liveFrame, markDirty: () => undefined, onRecovery: () => undefined,
            previewTransientDocument(request) {
              if (request.kind === 'show') { preview = request.previewDocument; token = `lease-${++sequence}`;
                clearCallback = () => request.onCleared?.('owner-cleared'); return { code: 'shown', leaseToken: token }; }
              if (request.leaseToken !== token) return { code: 'stale' };
              preview = null; liveFrame = null; const callback = clearCallback; clearCallback = null; callback?.(); return { code: 'cleared' };
            },
            previewTransientResources(request) {
              if ('kind' in request) return { code: 'released' };
              return request.resources.length === 0 ? { code: 'installed', installedLayerIds: [] } : { code: 'unavailable' };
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
          const graph: import('./assignmentTypes').CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: adapter.getSource().sourceDigest,
            operations: [{ ...item.operation, instanceId: 'ask', scope: { kind: 'whole-photo' } } as import('./assignmentTypes').CreativeAssignmentOperationV1], regions: [], protection: null };
          const attempt: import('./assignmentTypes').CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: 1,
            workEpoch: 1, attemptId: `attempt-${item.label.replace(/[^a-z0-9]+/giu, '-')}`, source: adapter.getSource(), parentBranchId: null, origin: 'local' };
          const draft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: 'assignment', branchId: 'branch-1', parentBranchId: null, intentRevision: 1, graph });
          if (!draft) throw new Error(`${item.label}: draft refused`);
          const prepared = await adapter.native.prepare(attempt, draft, new AbortController().signal);
          if (prepared.code !== 'draft-ready') { out.push({ label: item.label, prepared: prepared.reason }); adapter.dispose(); continue; }
          const draftOperations = preview ? JSON.stringify((preview as import('@/model/Document').Document).layers.flatMap(layer => layer.effects.map(({ type, enabled, params }) => ({ type, enabled, params })))) : null;
          const review = adapter.preparePublicationReview(attempt, prepared.draft.branchId);
          if ('code' in review) { out.push({ label: item.label, prepared: 'draft-ready', review: review.reason }); adapter.dispose(); continue; }
          const kept = await adapter.keep(review);
          const historyAfterKeep = store.useEditorStore.getState().history.undoStack.length;
          const keptPixels = read();
          const keptDocument = store.useEditorStore.getState().document!;
          const baselineUnchanged = JSON.stringify(keptDocument.layers.slice(0, 7)) === baseline && keptDocument.layers.length === 8 && keptDocument.selection === selection;
          const resourcesUnchanged = witnesses.every(witness => renderer.layerResourceWitnessMatches(witness)) && JSON.stringify(await resourceBytes()) === originalBytes;
          // Since 4440d58428 ("kept looks survive a marquee") every adjustment layer an Ask compile adds ignores the
          // live selection, so a whole-photo look on a layered photo reaches past a marquee drawn before the Keep.
          const selectionIgnored = keptDocument.layers[7]?.adjustmentSelection === 'ignore';
          const outsideSelectionChanged = selected && keptPixels.some((value, index) => Math.floor(index / 4) % width >= width / 2 && value !== sourcePixels[index]);
          const effects = (keptDocument.layers[7]?.effects ?? []).map(node => ({ type: node.type, params: node.params, enabled: node.enabled, opacity: node.opacity ?? 1 }));
          const expected = mapping.mapCreativeAssignmentTreatmentV1(item.operation, 'expected');
          if (expected) units.scaleCreativeAssignmentNodeV1(expected, Math.max(width, height) / 1500);
          // Ask's live compiler (ownedGraphCompiler) gives its clarity and sharpening the edge-safe rule; the shared mapper does not.
          if (expected && (expected.type === 'clarity' || expected.type === 'sharpen')) expected.params = { ...expected.params, edgeSafe: 1 };
          const operationsMatch = draftOperations === JSON.stringify(store.useEditorStore.getState().document!.layers.flatMap(layer => layer.effects.map(({ type, enabled, params }) => ({ type, enabled, params }))));
          store.useEditorStore.getState().undo();
          const undonePixels = read();
          const undoneExactLayers = JSON.stringify(store.useEditorStore.getState().document!.layers) === baseline && store.useEditorStore.getState().document!.selection === selection;
          out.push({ label: item.label, prepared: prepared.code, frameQuality: prepared.frame.quality,
            proven: prepared.evidence.length > 0 && prepared.evidence.every(evidence => evidence.channel === 'mechanical' && evidence.status === 'proven' && evidence.binding.frameId === prepared.frame.frameId),
            kept: kept.code, commands: historyAfterKeep - historyBefore,
            effects, expected: expected ? { type: expected.type, params: expected.params, enabled: expected.enabled, opacity: 1 } : null,
            operationsMatch,
            changed: keptPixels.some((value, index) => value !== sourcePixels[index]),
            undoneExact: undonePixels.every((value, index) => value === sourcePixels[index]), undoneExactLayers, baselineUnchanged, resourcesUnchanged, sourceTier: adapter.getSource().sourceTier, selectionIgnored, outsideSelectionChanged });
          adapter.dispose();
        }
        return out;
      }, { fallback: config.fallback, selected: config.selected, dimensions: config, cases: config.width > 24 ? CASES.filter(item => ['temperature', 'vignette', 'grain', 'sepia', 'glow', 'invert', 'tone'].includes(item.label)) : CASES });
      expect(results.map(item => item.label)).toEqual((config.width > 24 ? CASES.filter(item => ['temperature', 'vignette', 'grain', 'sepia', 'glow', 'invert', 'tone'].includes(item.label)) : CASES).map(item => item.label));
      for (const result of results) {
        // Document-relative blur below a pixel is allowed to round to the unchanged 8-bit output.
        const tinySpatial = config.width === 24 && ['blur', 'sharpen'].includes(result.label as string);
        expect(result, result.label as string).toMatchObject({ prepared: 'draft-ready', frameQuality: 'exact', proven: true, kept: 'committed', commands: 1,
          operationsMatch: true, changed: !tinySpatial, undoneExact: true, undoneExactLayers: true, baselineUnchanged: true, resourcesUnchanged: true, sourceTier: 'S4', selectionIgnored: true,
          outsideSelectionChanged: config.selected && !tinySpatial });
        expect(result.effects, result.label as string).toEqual([result.expected]);

      }
    } finally { await close(); }
  }, 300_000);
});
