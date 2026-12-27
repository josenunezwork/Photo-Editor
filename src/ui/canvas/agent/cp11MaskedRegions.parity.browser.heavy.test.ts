import { startModuleBrowser } from '@/test/moduleBrowser';
import { type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Full-size private S0 masked-backend qualification; protection and edited-source regions are separate.
 *
 * Operation × scope coverage inside the frozen CP0 §2 eight-instance bound. Three retained regions and a
 * whole-photo stack cannot both be maximal, so this fixture spends its eight instances on the cells that
 * only a masked multi-region graph can exercise:
 *
 * | Scope | Covered here | Deliberately not covered here |
 * |---|---|---|
 * | whole-photo | `exposure` (HDR range), `temperature` (with tint), `sharpen` (spatial stage read across masks) | `brightness-contrast`, `vibrance`, `clarity`, `gaussian-blur` |
 * | region `a`, `b` | `exposure` + `temperature` as one two-operation stack under one mask application | — |
 * | region `c` | `exposure` alone (single-operation stack) | `temperature` |
 *
 * The four uncovered whole-photo cells are qualified at this size on both backends by the 36-case
 * whole-photo matrix (`/private/tmp/cp11-3mp-native-receipts.json`); nothing regional is given up,
 * because `ownedGraphCompiler.mappedStage` admits only `exposure` and `temperature` at region scope,
 * and both are covered by regions `a` and `b`. Raising the eight-instance bound is not an option: it is
 * a frozen CP0 default owned by CP01.
 */
async function qualify(page: Page, fallback: boolean) {
  return page.evaluate(async fallback => {
    // Fetch independent module roots together; every case still owns a fresh browser realm.
    const [docs, layers, engine, registry, store, native, compiler, canonical, maskDigest] = await Promise.all([
      (0, eval)('import("/src/model/Document.ts")') as Promise<typeof import('@/model/Document')>,
      (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
      (0, eval)('import("/src/engine/Compositor.ts")') as Promise<typeof import('@/engine/Compositor')>,
      (0, eval)('import("/src/engine/ops/registry.ts")') as Promise<typeof import('@/engine/ops/registry')>,
      (0, eval)('import("/src/state/editorStore.ts")') as Promise<typeof import('@/state/editorStore')>,
      (0, eval)('import("/src/ui/canvas/agent/creativePartnerCandidateAdapter.ts")') as Promise<typeof import('./creativePartnerCandidateAdapter')>,
      (0, eval)('import("/src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts")') as Promise<typeof import('@/lib/automation/agent/creativePartner/ownedGraphCompiler')>,
      (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentCanonical.ts")') as Promise<typeof import('@/lib/automation/agent/creativePartner/assignmentCanonical')>,
      (0, eval)('import("/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts")') as Promise<typeof import('@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan')>,
    ]);
    type Region = import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1;
    type Operation = import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentOperationV1;
    type Frame = import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentFrameV1;
    type Effect = import('@/model/AdjustmentNode').AdjustmentNode;
    type Model = import('@/model/Document').Document;
    const width = 2000, height = 1500, count = width * height;
    const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };
    const timings: Record<string, number> = {};
    const readbacks = { native: 0, nativeBytes: 0, oracle: 0, oracleBytes: 0 };
    const audits: { label: string; created: number; deleted: number; liveTextures: number; liveBytes: number; peakTextures: number; peakBytes: number }[] = [];
    let combinedVerificationPeakBytes = 0;
    const started = performance.now();
    const makeRenderer = (label: string) => {
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; document.body.appendChild(canvas);
      const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
      if (!gl) throw new Error('WebGL2 unavailable');
      const extension = gl.getExtension.bind(gl);
      if (fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
      const audit = { label, created: 0, deleted: 0, liveTextures: 0, liveBytes: 0, peakTextures: 0, peakBytes: 0 };
      audits.push(audit);
      const allocations = new Map<WebGLTexture, number>();
      const create = gl.createTexture.bind(gl), remove = gl.deleteTexture.bind(gl), upload = gl.texImage2D.bind(gl);
      gl.createTexture = () => { const texture = create(); if (texture) {
        allocations.set(texture, 0); audit.created++; audit.liveTextures++; audit.peakTextures = Math.max(audit.peakTextures, audit.liveTextures);
      } return texture; };
      gl.deleteTexture = texture => { remove(texture); if (texture && allocations.has(texture)) {
        audit.liveBytes -= allocations.get(texture)!; allocations.delete(texture); audit.liveTextures--; audit.deleted++;
      } };
      gl.texImage2D = (...args: unknown[]) => {
        Reflect.apply(upload, gl, args);
        if (args[0] !== gl.TEXTURE_2D || args.length < 9 || typeof args[3] !== 'number' || typeof args[4] !== 'number') throw new Error('Unaccounted native texture upload shape');
        const texture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        if (!texture || !allocations.has(texture)) throw new Error('Untracked native texture');
        const bpp = args[2] === gl.RGBA16F ? 8 : args[2] === gl.RGBA8 || args[2] === gl.RGBA ? 4 : args[2] === gl.R16F ? 2 : args[2] === gl.R8 ? 1 : 0;
        if (!bpp) throw new Error(`Unaccounted native format ${String(args[2])}`);
        const bytes = args[3] * args[4] * bpp;
        audit.liveBytes += bytes - allocations.get(texture)!; allocations.set(texture, bytes);
        audit.peakBytes = Math.max(audit.peakBytes, audit.liveBytes);
        combinedVerificationPeakBytes = Math.max(combinedVerificationPeakBytes, audits.reduce((sum, value) => sum + value.liveBytes, 0));
      };
      const renderer = new engine.Compositor(canvas);
      assert(renderer.deepColorReadbackSupported() === !fallback, 'Actual requested native backend');
      return { renderer, audit, dispose: () => { renderer.dispose(); canvas.remove(); } };
    };
    const main = makeRenderer('native');
    const renderer = main.renderer;
    const source = docs.createDocument({ id: 'cp11-masked-3mp', name: 'Masked native source', width, height,
      layers: [layers.createRasterLayer({ id: 'source', name: 'Immutable source', width, height })], activeLayerId: 'source' });
    const sourceModel = JSON.stringify(source);
    // This case owns its full-size source buffer; preserve the original per-byte pattern.
    const pixels = new Uint8Array(count * 4);
    for (let index = 0; index < pixels.length; index++) {
      pixels[index] = index % 4 === 3 ? 255 : 13 + (index * 29) % 229;
    }
    renderer.uploadPixelsToLayer('source', width, height, pixels);
    const witness = renderer.captureLayerResourceWitness('source', width, height);
    if (!witness) throw new Error('Source residency witness unavailable');
    const sourceCurrent = () => assert(renderer.layerResourceWitnessMatches(witness), 'Original source resource was written or replaced');
    const digest = async (target: typeof main, model: Model, sourceId?: string) => {
      target.renderer.invalidate();
      const raw = target.renderer.captureCreativeNativeSnapshot(model, sourceId);
      if (!raw || raw.width !== width || raw.height !== height || raw.storage !== (fallback ? 'rgba8' : 'rgba16f-float32')) throw new Error('Native full-size snapshot unavailable');
      if (target === main) { readbacks.native++; readbacks.nativeBytes += raw.data.byteLength; }
      else { readbacks.oracle++; readbacks.oracleBytes += raw.data.byteLength; }
      const bytes = new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength).slice();
      const hashed = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(hashed), value => value.toString(16).padStart(2, '0')).join('');
    };
    const sourcePixels = await digest(main, source, 'source');
    store.useEditorStore.getState().setDocument(source);
    const bridge = { copyLayerChecked: (from: string, to: string) => renderer.copyLayerTexture(from, to),
      createMask: (layer: import('@/model/Layer').Layer, fill: number) => renderer.createMask(layer, fill),
      uploadMask: (id: string, w: number, h: number, data: Float32Array) => renderer.resources.uploadMaskData(id, w, h, data),
      installLayerMaskCheckedAsync: (layer: import('@/model/Layer').Layer, w: number, h: number, alpha8: Uint8Array, options?: { signal?: AbortSignal }) =>
        renderer.installLayerMaskCheckedAsync(layer, w, h, alpha8, options),
      readMaskPixels: (layer: import('@/model/Layer').Layer) => renderer.readMaskPixelsSrgb(layer),
      disposeLayer: (id: string) => renderer.disposeLayerResource(id) } as unknown as import('@/state/editorStore').LayerResourceBridge;
    let preview: Model | null = null;
    let liveFrame: import('./agentDisplayedTransientFrameInspection').DisplayedTransientFrameV1 | null = null;
    let clearCallback: (() => void) | null = null;
    let sequence = 0, token = '';
    const temporary = new Set<string>();
    const recoveries: string[] = [];
    let adapter: Awaited<ReturnType<typeof native.createCreativePartnerCandidateAdapterV1>> = null;
    try {
      const admissionStarted = performance.now();
      adapter = await native.createCreativePartnerCandidateAdapterV1({ expectedDocument: source, nativeStrategy: 'masked-adjustment-v1',
        compiler: compiler.CREATIVE_ASSIGNMENT_COMPILER_V1, ownerToken: 'cp11-masked-3mp',
        presentation: { visualLabel: 'Native mask qualification', announceShown: 'Shown', announceCleared: 'Cleared' },
        readEnvironment: () => { const state = store.useEditorStore.getState(); return state.document
          ? { document: state.document, history: state.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
        liveFrame: () => liveFrame, markDirty: () => undefined, onRecovery: () => recoveries.push('recovery'),
        previewTransientDocument(request) {
          if (request.kind === 'show') { preview = request.previewDocument; token = `mask-lease-${++sequence}`;
            clearCallback = () => request.onCleared?.('owner-cleared'); return { code: 'shown', leaseToken: token }; }
          if (request.leaseToken !== token) return { code: 'stale' };
          for (const id of temporary) renderer.disposeLayerResource(id);
          temporary.clear(); preview = null; liveFrame = null;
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
      timings.admissionMs = performance.now() - admissionStarted;
      if (!adapter) throw new Error('3MP S0 native source admission refused');
      const owner = adapter;
      assert(owner.getSource().sourceTier === 'S0' && owner.getSource().sourceDigest === sourcePixels, 'Exact admitted S0 source');
      const approved = new Map<string, Uint8Array>();
      // Asymmetric local stacks: `a` and `b` keep the two-operation stack that makes one-mask-per-stack
      // observable, `c` keeps a single-operation stack. Three whole-photo instances plus 2+2+1 local
      // instances is exactly the frozen eight-instance maximum at the three-region maximum.
      const localValues: Record<string, { readonly exposureMilliEv: number; readonly temperaturePermille: number | null }> = {
        a: { exposureMilliEv: 500, temperaturePermille: -260 },
        b: { exposureMilliEv: -450, temperaturePermille: 350 },
        c: { exposureMilliEv: 250, temperaturePermille: null },
      };
      const localCount = (regionId: string) => localValues[regionId]!.temperaturePermille === null ? 1 : 2;
      let revision = 0, oracleSequence = 0;
      let parentBranchId: string | null = null;
      const request = async (regions: readonly Region[], changedGlobal = false) => {
        const n = ++revision;
        const operations: Operation[] = [
          { instanceId: 'global-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: changedGlobal ? -200 : 800 },
          { instanceId: 'global-temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: changedGlobal ? -40 : 180, tintPermille: 30 },
          { instanceId: 'global-sharpen', scope: { kind: 'whole-photo' }, kind: 'sharpen', stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 30 },
        ];
        for (const region of regions) {
          const local = localValues[region.regionId]!;
          operations.push({ instanceId: `exposure-${region.regionId}`, scope: { kind: 'region', regionId: region.regionId }, kind: 'exposure', exposureMilliEv: local.exposureMilliEv });
          if (local.temperaturePermille !== null) operations.push({ instanceId: `temperature-${region.regionId}`,
            scope: { kind: 'region', regionId: region.regionId }, kind: 'temperature', temperaturePermille: local.temperaturePermille, tintPermille: 0 });
        }
        assert(operations.length <= 8, `Fixture exceeded the frozen eight-operation bound (${operations.length})`);
        const graph: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentGraphV1 = {
          version: 'creative-assignment-graph-v1', sourceDigest: sourcePixels, operations, regions, protection: null,
        };
        const attempt: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentAttemptV1 = {
          sessionId: 'cp11-mask-session', assignmentId: 'cp11-mask-assignment', intentRevision: n, workEpoch: n,
          attemptId: `mask-attempt-${n}`, source: owner.getSource(), parentBranchId, origin: 'local' };
        const draft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId, branchId: `mask-branch-${n}`, parentBranchId, intentRevision: n, graph });
        if (!draft) throw new Error(`Canonical graph ${n} refused`);
        const start = performance.now();
        const result = await owner.native.prepare(attempt, draft, new AbortController().signal);
        timings[`prepare${n}Ms`] = performance.now() - start;
        if (result.code !== 'draft-ready') throw new Error(`3MP masked preparation ${n} (${regions.length} regions): ${result.reason}`);
        parentBranchId = result.draft.branchId;
        return { attempt, result };
      };
      const documentScale = Math.max(width, height) / 1500;
      const globalEffects = (changed: boolean): Effect[] => [
        { id: 'oracle-exposure', type: 'exposure', params: { exposure: changed ? -0.2 : 0.8, blackLevel: 0 }, enabled: true, opacity: 1 },
        { id: 'oracle-temperature', type: 'color-temperature', params: { temperature: changed ? -0.04 : 0.18, tint: 0.03 }, enabled: true, opacity: 1 },
        { id: 'oracle-sharpen', type: 'sharpen', params: registry.withNewOpVersionedParams('sharpen', { stdDev: 0.75 * documentScale, scale: 0.6, threshold: 0.03 }), enabled: true, opacity: 1 },
      ];
      const localEffects = (regionId: string): Effect[] => {
        const local = localValues[regionId]!;
        const effects: Effect[] = [{ id: `oracle-local-exposure-${regionId}`, type: 'exposure', params: { exposure: local.exposureMilliEv / 1000, blackLevel: 0 }, enabled: true, opacity: 1 }];
        if (local.temperaturePermille !== null) effects.push({ id: `oracle-local-temperature-${regionId}`, type: 'color-temperature',
          params: { temperature: local.temperaturePermille / 1000, tint: 0 }, enabled: true, opacity: 1 });
        return effects;
      };
      // A separate native context reconstructs the intended document without compiler/proof helpers.
      // Its textures are measured separately and disposed before preparing the next actual candidate.
      const expected = async (regions: readonly Region[], changed = false) => {
        const start = performance.now();
        const oracle = makeRenderer(`oracle-${++oracleSequence}`);
        try {
          oracle.renderer.uploadPixelsToLayer('source', width, height, pixels);
          const model = structuredClone(source); model.layers[0].effects = globalEffects(changed);
          for (const region of regions) {
            const layer = layers.createAdjustmentLayer({ id: `oracle-${region.acceptanceId}`, name: region.regionId, width, height,
              effects: localEffects(region.regionId) });
            layer.hasMask = true; model.layers.push(layer); oracle.renderer.createMask(layer, 0);
            const alpha = approved.get(region.acceptanceId); if (!alpha) throw new Error('Oracle accepted bytes unavailable');
            const upload = new Float32Array(count);
            for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) upload[y * width + x] = alpha[(height - 1 - y) * width + x] / 255;
            oracle.renderer.resources.uploadMaskData(layer.id, width, height, upload);
          }
          return await digest(oracle, model);
        } finally { oracle.dispose(); timings.oracleMs = (timings.oracleMs ?? 0) + performance.now() - start; }
      };
      const adopt = async (regionId: string, generation: number, frame: Frame) => {
        const center = regionId === 'a' ? [generation === 1 ? 0.38 : 0.25, 0.46, 0.44, 0.42]
          : regionId === 'b' ? [0.61, 0.43, 0.4, 0.45] : [0.52, 0.65, 0.43, 0.34];
        const alpha8 = new Uint8Array(count);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const dx = ((x + 0.5) / width - center[0]) / center[2], dy = ((y + 0.5) / height - center[1]) / center[3];
          alpha8[y * width + x] = Math.round(255 * Math.max(0, Math.min(1, (1 - Math.sqrt(dx * dx + dy * dy)) / 0.42)));
        }
        const acceptanceId = `${regionId}-accepted-${generation}`;
        approved.set(acceptanceId, alpha8.slice());
        const accepted = await owner.adoptRegion({ frame, alpha8, region: { regionId, acceptanceId, source: owner.getSource(),
          referenceBranchId: frame.branchId, referenceFrameId: frame.frameId, width, height, mapping: 'identity-v1', maskGeneration: generation,
          maskDigest: maskDigest.reviewedSelectionAlpha8DigestV1(width, height, alpha8)!, provenance: 'drawn', polarity: 'edit-inside' } }, new AbortController().signal);
        if (accepted.code !== 'accepted') throw new Error(`3MP adoption ${acceptanceId}: ${accepted.reason}`);
        alpha8.fill(0); // Accepted preview and history must retain independent canonical bytes.
        return accepted.region;
      };
      const initial = await request([]);
      if (!preview) throw new Error('Initial displayed native frame unavailable');
      renderer.invalidate(); const globalRaw = renderer.captureCreativeNativeSnapshot(preview);
      if (!globalRaw) throw new Error('Global native range diagnostic unavailable');
      let globalMinimum = Infinity, globalMaximum = -Infinity;
      for (let index = 0; index < globalRaw.data.length; index++) if (index % 4 !== 3) {
        globalMinimum = Math.min(globalMinimum, globalRaw.data[index]); globalMaximum = Math.max(globalMaximum, globalRaw.data[index]);
      }
      // Temperature clamps exposure's HDR input, so this fixture's out-of-range channels came only from the old per-channel
      // sharpening. Ask's sharpening is now edge-safe (docs/adr/0286-adr-draft-sharpen-and-clarity-draw-no-coloured-or-dark.md) and stays inside the displayable range.
      if (!fallback) assert(globalMinimum >= 0 && globalMaximum <= 1, `Edge-safe global stage left the native range (${globalMinimum}, ${globalMaximum})`);
      const a = await adopt('a', 1, initial.result.frame), b = await adopt('b', 1, initial.result.frame), c = await adopt('c', 1, initial.result.frame);
      let fractionalTripleOverlap = 0;
      const aa = approved.get(a.acceptanceId)!, bb = approved.get(b.acceptanceId)!, cc = approved.get(c.acceptanceId)!;
      for (let index = 0; index < count; index++) if (aa[index] > 0 && aa[index] < 255 && bb[index] > 0 && bb[index] < 255 && cc[index] > 0 && cc[index] < 255) fractionalTripleOverlap++;
      assert(fractionalTripleOverlap > 0, 'Three genuinely fractional overlapping masks');
      const snapshots: string[] = [], nativeModels: string[] = [];
      const ids: Record<string, string>[] = [];
      const allOwned = new Set<string>();
      const effectSummary = (doc: import('@/model/Document').Document) => JSON.stringify(
        doc.layers.flatMap(layer => layer.effects.map(({ type, enabled, params }) => ({ type, enabled, params }))),
      );
      const publish = async (regions: readonly Region[], changed = false) => {
        const oracle = await expected(regions, changed);
        const prepared = await request(regions, changed);
        if (!preview) throw new Error('Native candidate was not displayed');
        const draftOperations = effectSummary(preview);
        assert(prepared.result.evidence.some(value => value.channel === 'mechanical' && value.kind === 'native-operations' && value.status === 'proven'), 'Missing draft native-operations evidence');
        const review = owner.preparePublicationReview(prepared.attempt, prepared.result.draft.branchId);
        if ('code' in review) throw new Error(`Publication review: ${review.reason}`);
        const start = performance.now();
        const kept = await owner.keep(review);
        timings[`keep${snapshots.length + 1}Ms`] = performance.now() - start;
        if (kept.code !== 'committed') throw new Error(`Keep: ${kept.code}`);
        const model = store.useEditorStore.getState().document!;
        assert(effectSummary(model) === draftOperations, 'Kept operations differ from draft operations');
        const actual = await digest(main, model);
        assert(actual === oracle, 'Kept pixels differ from independent complete native document');
        assert(model.layers.length === regions.length + 1 && model.layers[0].effects.length === 3, 'Unexpected native graph shape');
        const retained: Record<string, string> = {};
        regions.forEach((region, index) => {
          const layer = model.layers[index + 1];
          assert(layer.type === 'adjustment' && layer.effects.length === localCount(region.regionId) && layer.hasMask && layer.maskEnabled,
            'Local stack must be one masked adjustment carrying the whole region stack');
          retained[region.regionId] = layer.id; allOwned.add(layer.id);
        });
        snapshots.push(actual); nativeModels.push(JSON.stringify(model.layers)); ids.push(retained); sourceCurrent();
      };
      await publish([a, b, c]);
      await publish([c, b, a]);
      assert(snapshots[0] !== snapshots[1], 'Overlapping local stack order must not commute');
      assert(ids[0].a === ids[1].a && ids[0].b === ids[1].b && ids[0].c === ids[1].c, 'Reordering changed retained region identities');
      const beforeRefine = await request([c, b, a]);
      const refined = await adopt('a', 2, beforeRefine.result.frame);
      await publish([c, b, refined]);
      assert(snapshots[2] !== snapshots[1] && ids[2].a !== ids[1].a && ids[2].b === ids[1].b && ids[2].c === ids[1].c, 'Refinement must replace only the changed mask identity');
      await publish([c, b, refined], true);
      assert(snapshots[3] !== snapshots[2], 'Changed global treatment did not reach local stacks');
      await publish([c, refined], true);
      owner.releaseRegion(b);
      assert(snapshots[4] !== snapshots[3] && renderer.layerResourceAbsent(ids[3].b), 'Removed region remained installed');
      assert(store.useEditorStore.getState().history.undoStack.length === 5, 'Exactly five Keep history entries');
      assert(await digest(main, source, 'source') === sourcePixels, 'Source native bytes changed during editing');
      owner.dispose();
      const historyStarted = performance.now();
      for (let index = 4; index >= 0; index--) {
        store.useEditorStore.getState().undo(); const model = store.useEditorStore.getState().document!;
        assert(await digest(main, model) === (index === 0 ? sourcePixels : snapshots[index - 1]), `Undo ${index} pixels`);
        assert(JSON.stringify(model.layers) === (index === 0 ? JSON.stringify(source.layers) : nativeModels[index - 1]), `Undo ${index} model`); sourceCurrent();
      }
      assert([...allOwned].every(id => renderer.layerResourceAbsent(id)), 'Undo to original retained owned GPU resources');
      for (let index = 0; index < 5; index++) {
        store.useEditorStore.getState().redo(); const model = store.useEditorStore.getState().document!;
        assert(await digest(main, model) === snapshots[index], `Redo ${index} pixels`);
        assert(JSON.stringify(model.layers) === nativeModels[index], `Redo ${index} model`); sourceCurrent();
      }
      timings.historyMs = performance.now() - historyStarted;
      assert(await digest(main, source, 'source') === sourcePixels && JSON.stringify(source) === sourceModel, 'Original source identity after full history traversal');
      assert(renderer.layerResourceAbsent(ids[0].a) && renderer.layerResourceAbsent(ids[0].b), 'Redo final state restored retired mask resources');
      assert(recoveries.length === 0, 'Unexpected native recovery');
      timings.fixtureMs = performance.now() - started;
      return { width, height, fallback, sourceTier: owner.getSource().sourceTier, keeps: snapshots.length, fractionalTripleOverlap,
        globalMinimum, globalMaximum, audits, combinedVerificationPeakBytes, readbacks, timings, recoveries,
        coverage: { instances: 3 + localCount('a') + localCount('b') + localCount('c'),
          wholePhoto: ['exposure', 'temperature', 'sharpen'],
          wholePhotoDeferredToWholePhotoMatrix: ['brightness-contrast', 'vibrance', 'clarity', 'gaussian-blur'],
          region: { a: localCount('a'), b: localCount('b'), c: localCount('c') } } };
    } finally { adapter?.dispose(); store.useEditorStore.getState().setDocument(null); main.dispose(); }
  }, fallback);
}

describe('CP11 full-size native masked region qualification', () => {
  let browser: Browser;
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    browser = host.browser;
  }, 180_000);
  afterAll(async () => { await host?.close(); });
  // 3 MP native qualification runs: 14.4 s (RGBA8=false) and 9.2 s (RGBA8=true)
  // here, unchanged under `--coverage` because the work happens inside the page.
  // A two-core ubuntu runner on software WebGL is far slower than that and blew
  // the old 180 s ceiling in CI run 35139293215, so these take the same 900 s
  // ceiling the heaviest sibling parity run already carries. It is there to stop
  // a hang, not to police throughput.
  for (const fallback of [false, true]) it(`3MP S0 three ordered masks, refinement, removal and history (RGBA8=${fallback})`, async () => {
    const page = await browser.newPage();
    try {
      await page.goto(host.url);
      const result = await qualify(page, fallback);
      console.info('CP11_3MP_MASKED_RECEIPT', JSON.stringify(result));
      expect(result.width * result.height).toBe(3_000_000); expect(result.sourceTier).toBe('S0'); expect(result.keeps).toBe(5);
      expect(result.fractionalTripleOverlap).toBeGreaterThan(0); expect(result.recoveries).toEqual([]);
      // The frozen CP0 §2 bound, restated at the gate: three regions plus this whole-photo stack is exactly eight.
      expect(result.coverage.instances).toBe(8);
      expect(result.coverage.wholePhoto).toEqual(['exposure', 'temperature', 'sharpen']);
      expect(result.coverage.region).toEqual({ a: 2, b: 2, c: 1 });
      for (const audit of result.audits) {
        expect(audit.created).toBeGreaterThan(0); expect(audit.deleted).toBe(audit.created);
        expect(audit.liveTextures).toBe(0); expect(audit.liveBytes).toBe(0);
      }
    } finally { await page.close(); }
  }, 900_000);
});
