import { startModuleBrowser } from '@/test/moduleBrowser';
import { type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keptLookKeyV1 } from '@/lib/automation/agent/creativePartner/keptLookMemory';

type Scenario = Readonly<{
  fallback: boolean;
  tier: 'S0' | 'S2' | 'S3';
  fullSize?: boolean;
  maskEnabled: boolean;
  recipe?: 'basic' | 'gaussian' | 'sharpen';
  action: 'history' | 'nonopaque-base' | 'missing-mask' | 'wrong-mask-size' | 'mutate-raster' | 'mutate-mask' | 'manual-pending';
}>;

/** Actual native adapter/compositor/History qualification; this is not the mounted Ask UI gate. */
async function runFixture(page: Page, scenario: Scenario) {
  return page.evaluate(async input => {
    // Fetch independent module roots together; every case still owns a fresh browser realm.
    const [docs, layers, engine, store, native, compiler, canonical] = await Promise.all([
      (0, eval)('import("/src/model/Document.ts")') as Promise<typeof import('@/model/Document')>,
      (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
      (0, eval)('import("/src/engine/Compositor.ts")') as Promise<typeof import('@/engine/Compositor')>,
      (0, eval)('import("/src/state/editorStore.ts")') as Promise<typeof import('@/state/editorStore')>,
      (0, eval)('import("/src/ui/canvas/agent/creativePartnerCandidateAdapter.ts")') as Promise<typeof import('./creativePartnerCandidateAdapter')>,
      (0, eval)('import("/src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts")') as Promise<typeof import('@/lib/automation/agent/creativePartner/ownedGraphCompiler')>,
      (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentCanonical.ts")') as Promise<typeof import('@/lib/automation/agent/creativePartner/assignmentCanonical')>,
    ]);
    const width = input.fullSize ? 2000 : 9, height = input.fullSize ? 1500 : 5;
    const timings: Record<string, number> = {};
    const fixtureStarted = performance.now();
    const originals: import('@/model/AdjustmentNode').AdjustmentNode[] = [
      { id: 'user-exposure', type: 'exposure', params: { exposure: 0.7, blackLevel: 0.015 }, enabled: true, opacity: 0.42 },
      { id: 'user-zero-temperature', type: 'color-temperature', params: { temperature: 0, tint: 0 }, enabled: true, opacity: 1 },
      { id: 'user-disabled-temperature', type: 'color-temperature', params: { temperature: 0.9, tint: 0.2 }, enabled: false, opacity: 0.33 },
      { id: 'user-contrast', type: 'brightness-contrast', params: { brightness: 0.05, contrast: 0.15 }, enabled: true, opacity: 0.62 },
      { id: 'user-vibrance', type: 'vibrance', params: { vibrance: 0.18, saturation: -0.07 }, enabled: true, opacity: 1 },
      { id: 'user-disabled-exposure', type: 'exposure', params: { exposure: 2, blackLevel: 0 }, enabled: false },
      { id: 'user-zero-opacity', type: 'color-temperature', params: { temperature: -0.8, tint: 0.1 }, enabled: true, opacity: 0 },
      { id: 'user-native-defaults', type: 'brightness-contrast', params: {}, enabled: true },
    ];
    // Small fixtures pin disabled and zero-opacity preservation. Full-size edited sources
    // exercise the admitted eight-node ceiling with every existing node executing.
    if (input.fullSize) for (const effect of originals) {
      effect.enabled = true;
      if (effect.opacity === 0) effect.opacity = 0.5;
    }
    const source = docs.createDocument({ id: 'cp11-photo', name: 'Already edited photo', width, height,
      layers: [layers.createRasterLayer({ id: 'base', name: 'Original base', width, height }),
        ...(input.tier === 'S3' ? [layers.createRasterLayer({ id: 'upper', name: 'Original upper', width, height,
          opacity: 0.61, hasMask: true, maskEnabled: input.maskEnabled, maskLinked: false })] : [])], activeLayerId: 'base' });
    source.layers[0].effects = structuredClone(input.tier === 'S0' ? [] : input.tier === 'S2' ? originals : originals.slice(0, 4));
    if (input.tier === 'S3') source.layers[1].effects = structuredClone(originals.slice(4));
    const sourceModel = JSON.stringify(source);
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; document.body.appendChild(canvas);
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    const extension = gl.getExtension.bind(gl);
    if (input.fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
    // Observe real allocations without changing native behavior. Counts include pool/cache/source
    // textures, but deliberately do not claim browser/driver memory or CPU snapshot accounting.
    const allocations = new Map<WebGLTexture, number>();
    const resources = { created: 0, deleted: 0, peakTextures: 0, peakTextureBytes: 0, liveTextureBytes: 0,
      afterSourceUploadTextureBytes: 0, afterDisposeTextures: -1, afterDisposeBytes: -1, nativeReadbacks: 0, nativeReadbackBytes: 0 };
    if (input.fullSize) {
      const createTexture = gl.createTexture.bind(gl), deleteTexture = gl.deleteTexture.bind(gl), texImage2D = gl.texImage2D.bind(gl);
      gl.createTexture = () => { const texture = createTexture(); if (texture) {
        allocations.set(texture, 0); resources.created++; resources.peakTextures = Math.max(resources.peakTextures, allocations.size);
      } return texture; };
      gl.deleteTexture = texture => { deleteTexture(texture); if (texture && allocations.has(texture)) {
        resources.liveTextureBytes -= allocations.get(texture)!; allocations.delete(texture); resources.deleted++;
      } };
      gl.texImage2D = (...args: unknown[]) => {
        Reflect.apply(texImage2D, gl, args);
        if (args[0] !== gl.TEXTURE_2D || args.length < 9 || typeof args[3] !== 'number' || typeof args[4] !== 'number') {
          throw new Error('Full-size texture allocation observer encountered an unaccounted upload shape');
        }
        const texture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        if (!texture || !allocations.has(texture)) throw new Error('Untracked native texture allocation');
        const bytesPerPixel = args[2] === gl.RGBA16F ? 8 : args[2] === gl.RGBA8 || args[2] === gl.RGBA ? 4
          : args[2] === gl.R16F ? 2 : args[2] === gl.R8 ? 1 : 0;
        if (!bytesPerPixel) throw new Error(`Unaccounted native texture format ${String(args[2])}`);
        const bytes = args[3] * args[4] * bytesPerPixel;
        resources.liveTextureBytes += bytes - allocations.get(texture)!; allocations.set(texture, bytes);
        resources.peakTextureBytes = Math.max(resources.peakTextureBytes, resources.liveTextureBytes);
      };
    }
    const renderer = new engine.Compositor(canvas);
    // Keep every source byte identical while avoiding millions of array-like callbacks at 3MP.
    // Buffers remain private to this case; no source, mask, or renderer is reused.
    const basePixels = new Uint8Array(width * height * 4);
    for (let index = 0; index < basePixels.length; index++) {
      basePixels[index] = index % 4 === 3 ? 255 : 13 + (index * 29) % 211;
    }
    if (input.action === 'nonopaque-base') basePixels[7] = 254;
    const upperPixels = new Uint8Array(input.tier === 'S3' ? width * height * 4 : 0);
    const upperAlpha = [0, 17, 85, 170, 254, 255];
    for (let index = 0; index < upperPixels.length; index++) {
      upperPixels[index] = index % 4 === 3 ? upperAlpha[Math.floor(index / 4) % 6]! : 9 + (index * 43) % 231;
    }
    const mask = new Float32Array(input.tier === 'S3' ? width * height : 0);
    const maskAlpha = [0, 1, 0.125, 0.375, 0.75, 1, 0];
    for (let index = 0; index < mask.length; index++) mask[index] = maskAlpha[index % 7]!;
    renderer.uploadPixelsToLayer('base', width, height, basePixels);
    if (input.tier === 'S3') {
      renderer.uploadPixelsToLayer('upper', width, height, upperPixels);
      if (input.action === 'wrong-mask-size') renderer.resources.uploadMaskData('upper', 1, 1, new Float32Array([1]));
      else if (input.action !== 'missing-mask') renderer.resources.uploadMaskData('upper', width, height, mask);
    }
    resources.afterSourceUploadTextureBytes = resources.liveTextureBytes;
    store.useEditorStore.getState().setDocument(source);
    const bridge = { copyLayerChecked: (from: string, to: string) => renderer.copyLayerTexture(from, to),
      createMask: (layer: import('@/model/Layer').Layer, fill: number) => renderer.createMask(layer, fill),
      uploadMask: (id: string, w: number, h: number, data: Float32Array) => renderer.resources.uploadMaskData(id, w, h, data),
      readMaskPixels: (layer: import('@/model/Layer').Layer) => renderer.readMaskPixelsSrgb(layer),
      disposeLayer: (id: string) => renderer.disposeLayerResource(id) } as unknown as import('@/state/editorStore').LayerResourceBridge;
    const baselineWitnesses = source.layers.map(layer => renderer.captureLayerResourceWitness(layer.id, width, height));
    const read = async (model: import('@/model/Document').Document) => {
      const started = performance.now();
      renderer.invalidate();
      const pixels = renderer.captureCreativeNativeSnapshot(model);
      if (!pixels) throw new Error('Native readback unavailable');
      if (!input.fullSize) return Array.from(pixels.data);
      resources.nativeReadbacks++; resources.nativeReadbackBytes += pixels.data.byteLength;
      timings.nativeReadbackMs = (timings.nativeReadbackMs ?? 0) + performance.now() - started;
      const digestStarted = performance.now();
      // Exact raw native bytes, hashed sequentially; no huge boxed arrays cross the browser bridge.
      const bytes = new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength).slice();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      timings.digestMs = (timings.digestMs ?? 0) + performance.now() - digestStarted;
      return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    };
    const readLive = () => read(store.useEditorStore.getState().document!);
    const baselinePixels = await readLive();
    let preview: import('@/model/Document').Document | null = null;
    let clearCallback: (() => void) | null = null;
    let liveFrame: import('./agentDisplayedTransientFrameInspection').DisplayedTransientFrameV1 | null = null;
    let sequence = 0, token = '', shown = 0;
    let releaseDisplay: () => void = () => undefined;
    let enteredDisplay: () => void = () => undefined;
    const displayEntered = new Promise<void>(resolve => { enteredDisplay = resolve; });
    const displayBarrier = new Promise<void>(resolve => { releaseDisplay = resolve; });
    const temporary = new Set<string>();
    const recoveries: string[] = [];
    let adapter: Awaited<ReturnType<typeof native.createCreativePartnerCandidateAdapterV1>> = null;
    try {
      const admissionStarted = performance.now();
      adapter = await native.createCreativePartnerCandidateAdapterV1({ expectedDocument: source, compiler: compiler.CREATIVE_ASSIGNMENT_COMPILER_V1,
        ownerToken: 'cp11-native', presentation: { visualLabel: 'Graph qualification', announceShown: 'Shown', announceCleared: 'Cleared' },
        readEnvironment: () => { const state = store.useEditorStore.getState(); return state.document
          ? { document: state.document, history: state.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
        liveFrame: () => liveFrame, markDirty: () => undefined, onRecovery: () => recoveries.push('recovery'),
        previewTransientDocument(request) {
          if (request.kind === 'show') {
            preview = request.previewDocument; token = `lease-${++sequence}`; shown++;
            clearCallback = () => request.onCleared?.('owner-cleared'); return { code: 'shown', leaseToken: token };
          }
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
            renderer.resources.uploadMaskData(resource.layerId, resource.width, resource.height, resource.data);
          }
          return { code: 'installed', installedLayerIds: [...temporary] };
        },
        async awaitDisplayedTransientFrame(ownerToken, leaseToken) {
          enteredDisplay?.();
          if (input.action === 'manual-pending') await displayBarrier;
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          if (!preview || leaseToken !== token) return null;
          renderer.invalidate(); renderer.render(preview, { zoom: 1, panX: 0, panY: 0 }, { width, height, dpr: 1 });
          liveFrame = Object.freeze({ lease: Object.freeze({}), ownerToken, leaseToken, frameSequence: sequence, documentId: source.id,
            sourceRevision: store.useEditorStore.getState().document!.revision, transientRenderRevision: -sequence - 1 });
          return liveFrame;
        },
      });
      timings.admissionMs = performance.now() - admissionStarted;
      if (input.action === 'nonopaque-base' || input.action === 'missing-mask' || input.action === 'wrong-mask-size') return {
        code: 'admission', admitted: adapter !== null, sourceUnchanged: JSON.stringify(source) === sourceModel,
        historyCount: store.useEditorStore.getState().history.undoStack.length, shown,
      };
      if (!adapter) throw new Error(`${input.tier} native source admission refused`);
      const owner = adapter;
      const sourceTier = owner.getSource().sourceTier;
      const originalDigest = owner.getSource().sourceDigest;
      let intent = 0;
      let parentBranchId: string | null = null;
      const request = async (temperature: number) => {
        const revision = ++intent;
        const recipe = input.fullSize && revision === 2 ? 'sharpen' : input.recipe;
        const graph: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentGraphV1 = {
          version: 'creative-assignment-graph-v1', sourceDigest: originalDigest,
          operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 },
            ...(recipe && recipe !== 'basic' ? [{ instanceId: 'contrast', scope: { kind: 'whole-photo' as const },
              kind: 'brightness-contrast' as const, brightnessPermille: 80, contrastPermille: -90 }] : []),
            { instanceId: 'temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: temperature,
              tintPermille: recipe && recipe !== 'basic' ? 30 : 0 },
            ...(recipe && recipe !== 'basic' ? [
              { instanceId: 'vibrance', scope: { kind: 'whole-photo' as const }, kind: 'vibrance' as const, vibrancePermille: 120, saturationPermille: -40 },
              { instanceId: 'clarity', scope: { kind: 'whole-photo' as const }, kind: 'clarity' as const, amountPermille: 110, radiusPixels: 2 },
              ...(recipe === 'gaussian' ? [{ instanceId: 'soften', scope: { kind: 'whole-photo' as const }, kind: 'gaussian-blur' as const, stdDevMilliPixels: 1250 }]
                : [{ instanceId: 'detail', scope: { kind: 'whole-photo' as const }, kind: 'sharpen' as const, stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 30 }]),
            ] : [])],
          regions: [], protection: null,
        };
        const attempt: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentAttemptV1 = {
          sessionId: 'cp11-session', assignmentId: 'cp11-assignment', intentRevision: revision, workEpoch: revision,
          attemptId: `cp11-attempt-${revision}`, source: owner.getSource(), parentBranchId, origin: 'local',
        };
        const draft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: 'cp11-assignment', branchId: `branch-${revision}`,
          parentBranchId, intentRevision: revision, graph });
        if (!draft) throw new Error('Canonical draft refused');
        const started = performance.now();
        const result = await owner.native.prepare(attempt, draft, new AbortController().signal);
        timings[`prepare${revision}Ms`] = performance.now() - started;
        if (result.code === 'draft-ready') parentBranchId = result.draft.branchId;
        return { attempt, result };
      };
      if (input.action === 'manual-pending') {
        const pending = request(180);
        const stage = await Promise.race([displayEntered.then(() => 'display' as const), pending.then(() => 'settled' as const)]);
        if (stage !== 'display') throw new Error('Preparation settled before the manual-edit barrier');
        store.useEditorStore.getState().setLayerName(source.layers[source.layers.length - 1].id, 'Manual work retained');
        const manual = store.useEditorStore.getState().document;
        releaseDisplay?.();
        const result = await pending;
        return { code: 'manual', result: result.result.code, sameDocument: store.useEditorStore.getState().document === manual,
          name: manual!.layers[manual!.layers.length - 1].name, historyCount: store.useEditorStore.getState().history.undoStack.length };
      }
      const effectSummary = (model: import('@/model/Document').Document) => JSON.stringify(
        model.layers.flatMap(layer => layer.effects.map(({ type, enabled, params }) => ({ type, enabled, params }))),
      );
      const first = await request(180);
      if (first.result.code !== 'draft-ready') throw new Error(`Prepare1: ${first.result.reason}`);
      const firstDraftOperations = effectSummary(preview!);
      const firstEvidenceProven = first.result.evidence.some(value => value.channel === 'mechanical' && value.kind === 'native-operations' && value.status === 'proven');
      const firstReview = owner.preparePublicationReview(first.attempt, first.result.draft.branchId);
      if ('code' in firstReview) throw new Error(`Review1: ${firstReview.reason}`);
      if (input.action === 'mutate-raster' || input.action === 'mutate-mask') {
        const id = input.tier === 'S3' ? 'upper' : 'base';
        if (input.action === 'mutate-raster') {
          const changed = (input.tier === 'S3' ? upperPixels : basePixels).slice(); changed[0] = 241;
          renderer.uploadPixelsToLayer(id, width, height, changed);
        } else {
          const changed = mask.slice(); changed[0] = 1;
          renderer.resources.uploadMaskData('upper', width, height, changed);
        }
        const frameCurrent = owner.isFrameCurrent(first.result.frame);
        const mutated = await readLive();
        const kept = await owner.keep(firstReview);
        return { code: 'mutation', frameCurrent, keepCode: kept.code, historyCount: store.useEditorStore.getState().history.undoStack.length,
          unchangedModel: JSON.stringify(store.useEditorStore.getState().document) === sourceModel, retainedChangedPixels: JSON.stringify(await readLive()) === JSON.stringify(mutated) };
      }
      // Independent native-document oracle: no CP compiler/mapping/snapshot matcher participates.
      const documentScale = Math.max(width, height) / 1500;
      const expected = (temperature: number, recipe = input.recipe) => {
        const model = structuredClone(source);
        const effects: import('@/model/AdjustmentNode').AdjustmentNode[] = [
          { id: 'oracle-exposure', type: 'exposure', params: { exposure: 0.25, blackLevel: 0 }, enabled: true, opacity: 1 },
          ...(recipe && recipe !== 'basic' ? [{ id: 'oracle-contrast', type: 'brightness-contrast' as const,
            params: { brightness: 0.08, contrast: -0.09 }, enabled: true, opacity: 1 }] : []),
          { id: 'oracle-temperature', type: 'color-temperature', params: { temperature: temperature / 1000,
            tint: recipe && recipe !== 'basic' ? 0.03 : 0 }, enabled: true, opacity: 1 },
          ...(recipe && recipe !== 'basic' ? [
            { id: 'oracle-vibrance', type: 'vibrance' as const, params: { vibrance: 0.12, saturation: -0.04 }, enabled: true, opacity: 1 },
            { id: 'oracle-clarity', type: 'clarity' as const, params: { amount: 0.11, radius: 2 * documentScale, edgeSafe: 1 }, enabled: true, opacity: 1 },
            ...(recipe === 'gaussian' ? [{ id: 'oracle-soften', type: 'gaussian-blur' as const,
              params: { stdDevX: 1.25 * documentScale, stdDevY: 1.25 * documentScale }, enabled: true, opacity: 1 }]
              : [{ id: 'oracle-detail', type: 'sharpen' as const, params: { stdDev: 0.75 * documentScale, scale: 0.6, threshold: 0.03, edgeSafe: 1 }, enabled: true, opacity: 1 }]),
          ] : []),
        ];
        if (input.tier !== 'S3') model.layers[0].effects.push(...effects);
        else model.layers.push(layers.createAdjustmentLayer({ id: 'oracle-adjustment', name: 'Oracle', width, height, effects, adjustmentScope: 'backdrop' }));
        return read(model);
      };
      const expectedFirst = await expected(180);
      const previewHistoryCount = store.useEditorStore.getState().history.undoStack.length;
      const firstKeepStarted = performance.now();
      const firstKeep = await owner.keep(firstReview);
      timings.keep1Ms = performance.now() - firstKeepStarted;
      if (firstKeep.code !== 'committed') throw new Error(`Keep1: ${firstKeep.code}`);
      const firstDocument = structuredClone(store.useEditorStore.getState().document!);
      const firstOperationsMatch = firstDraftOperations === effectSummary(firstDocument);
      const firstPixels = await readLive();
      const second = await request(40);
      if (second.result.code !== 'draft-ready') throw new Error(`Prepare2: ${second.result.reason}`);
      const expectedSecond = await expected(40, input.fullSize ? 'sharpen' : input.recipe);
      const secondDraftOperations = effectSummary(preview!);
      const secondEvidenceProven = second.result.evidence.some(value => value.channel === 'mechanical' && value.kind === 'native-operations' && value.status === 'proven');
      const secondReview = owner.preparePublicationReview(second.attempt, second.result.draft.branchId);
      if ('code' in secondReview) throw new Error(`Review2: ${secondReview.reason}`);
      const secondKeepStarted = performance.now();
      const secondKeep = await owner.keep(secondReview);
      timings.keep2Ms = performance.now() - secondKeepStarted;
      if (secondKeep.code !== 'committed') throw new Error(`Keep2: ${secondKeep.code}`);
      const secondDocument = structuredClone(store.useEditorStore.getState().document!);
      const secondOperationsMatch = secondDraftOperations === effectSummary(secondDocument);
      const secondPixels = await readLive();
      const count = store.useEditorStore.getState().history.undoStack.length;
      const witnessesCurrent = () => baselineWitnesses.every(witness => witness !== null && renderer.layerResourceWitnessMatches(witness));
      const baselineResourcesRetained = witnessesCurrent();
      owner.dispose();
      const historyStarted = performance.now();
      store.useEditorStore.getState().undo(); const undoSecond = await readLive();
      store.useEditorStore.getState().undo(); const undoFirst = await readLive();
      const undoModel = JSON.stringify(store.useEditorStore.getState().document!.layers);
      store.useEditorStore.getState().redo(); const redoFirst = await readLive();
      store.useEditorStore.getState().redo(); const redoSecond = await readLive();
      timings.historyMs = performance.now() - historyStarted;
      const afterHistoryResourcesRetained = witnessesCurrent();
      const preservedLayers = (model: import('@/model/Document').Document) => source.layers.every((layer, index) => {
        const { effects, ...metadata } = model.layers[index];
        const { effects: originalEffects, ...originalMetadata } = layer;
        return JSON.stringify(metadata) === JSON.stringify(originalMetadata)
          && JSON.stringify(effects.slice(0, originalEffects.length)) === JSON.stringify(originalEffects)
          && (input.tier !== 'S3' || effects.length === originalEffects.length);
      });
      const ownedEffects = (model: import('@/model/Document').Document) => input.tier === 'S3'
        ? model.layers[model.layers.length - 1].effects : model.layers[0].effects.slice(source.layers[0].effects.length);
      const ownedOperationTypes = [...new Set([...ownedEffects(firstDocument), ...ownedEffects(secondDocument)].map(effect => effect.type))].sort();
      timings.fixtureMs = performance.now() - fixtureStarted;
      return { code: 'history', sourceTier, width, height, resources, timings, originalDigest, ownedOperationTypes, previewHistoryCount, float: renderer.deepColorReadbackSupported(), count,
        sourceUnchanged: JSON.stringify(source) === sourceModel, baselineResourcesRetained, afterHistoryResourcesRetained,
        preserved: preservedLayers(firstDocument) && preservedLayers(secondDocument),
        originalLayers: JSON.stringify(source.layers), undoModel,
        firstIds: firstDocument.layers.map(layer => layer.id), secondIds: secondDocument.layers.map(layer => layer.id),
        firstEffects: firstDocument.layers.map(layer => layer.effects.map(effect => effect.id)),
        secondEffects: secondDocument.layers.map(layer => layer.effects.map(effect => effect.id)),
        types: secondDocument.layers.map(layer => layer.type),
        expectedFirst, expectedSecond, firstOperationsMatch, secondOperationsMatch, firstEvidenceProven, secondEvidenceProven,
        firstPixels, secondPixels, baselinePixels, undoSecond, undoFirst, redoFirst, redoSecond, recoveries };
    } finally { releaseDisplay?.(); adapter?.dispose(); store.useEditorStore.getState().setDocument(null); renderer.dispose();
      resources.afterDisposeTextures = allocations.size; resources.afterDisposeBytes = resources.liveTextureBytes;
    }
  }, scenario);
}

/** Ids as they last from one Keep to the next: in those of Ask's own looks the fingerprint of the layer changes with it. */
const lasting = (layers: readonly (readonly string[])[] | undefined) => layers!.map(ids => ids.map(keptLookKeyV1));

describe('CP11 existing native source graph qualification', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  let browser: Browser;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    browser = host.browser;
  }, 60_000);
  afterAll(async () => { await host?.close(); });

  // Six sequential full-size cases cover all seven operations per source tier/backend:
  // Gaussian in the first draft, Sharpen in its replacement, with five shared pointwise/local-tone ops.
  // This is a capacity qualification with stage timings, not a concurrent throughput benchmark.
  for (const fallback of [false, true]) for (const tier of ['S0', 'S2', 'S3'] as const) {
    it(`3MP full-size ${tier} all seven whole-photo operations (RGBA8=${fallback})`, async () => {
      const page = await browser.newPage();
      try {
        await page.goto(host.url);
        const result = await runFixture(page, { tier, fallback, fullSize: true, recipe: 'gaussian', maskEnabled: true, action: 'history' });
        expect(result.code).toBe('history');
        if (result.code !== 'history' || !result.resources || result.width === undefined || result.height === undefined) throw new Error('Unexpected full-size outcome');
        console.info('CP11_3MP_NATIVE_RECEIPT', JSON.stringify({ tier, fallback, width: result.width, height: result.height,
          nativeOperationTypes: result.ownedOperationTypes, resources: result.resources, timings: result.timings }));
        expect(result.width * result.height).toBe(3_000_000);
        expect(result.ownedOperationTypes).toEqual(['brightness-contrast', 'clarity', 'color-temperature', 'exposure', 'gaussian-blur', 'sharpen', 'vibrance']);
        expect(result.sourceTier).toBe(tier); expect(result.float).toBe(!fallback);
        expect(result.originalDigest).toBe(result.baselinePixels);
        expect(result.count).toBe(2); expect(result.previewHistoryCount).toBe(0);
        expect(result.sourceUnchanged).toBe(true); expect(result.preserved).toBe(true);
        expect(result.baselineResourcesRetained).toBe(true); expect(result.afterHistoryResourcesRetained).toBe(true);
        expect(result.firstIds).toEqual(result.secondIds);
        expect(lasting(result.firstEffects).map(effects => effects.slice(0, -1))).toEqual(lasting(result.secondEffects).map(effects => effects.slice(0, -1)));
        expect(result.firstEffects!.map(effects => effects.length)).toEqual(tier === 'S0' ? [6] : tier === 'S2' ? [14] : [4, 4, 6]);
        expect(result.types).toEqual(tier === 'S3' ? ['raster', 'raster', 'adjustment'] : ['raster']);
        expect(result.firstEvidenceProven).toBe(true); expect(result.secondEvidenceProven).toBe(true);
        expect(result.firstOperationsMatch).toBe(true); expect(result.firstPixels).toBe(result.expectedFirst);
        expect(result.secondOperationsMatch).toBe(true); expect(result.secondPixels).toBe(result.expectedSecond);
        expect(result.firstPixels).not.toBe(result.secondPixels);
        expect(result.undoSecond).toBe(result.firstPixels); expect(result.undoFirst).toBe(result.baselinePixels);
        expect(result.redoFirst).toBe(result.firstPixels); expect(result.redoSecond).toBe(result.secondPixels);
        expect(result.undoModel).toBe(result.originalLayers); expect(result.recoveries).toEqual([]);
        expect(result.resources.nativeReadbacks).toBe(9);
        expect(result.resources.nativeReadbackBytes).toBe(9 * 3_000_000 * (fallback ? 4 : 16));
        expect(result.resources.afterSourceUploadTextureBytes).toBeGreaterThanOrEqual(3_000_000 * (fallback ? 4 : 8) * (tier === 'S3' ? 2 : 1));
        expect(result.resources.created).toBeGreaterThan(0); expect(result.resources.deleted).toBe(result.resources.created);
        expect(result.resources.afterDisposeTextures).toBe(0); expect(result.resources.afterDisposeBytes).toBe(0);
      } finally { await page.close(); }
    }, 180_000);
  }

  for (const fallback of [false, true]) {
    for (const recipe of ['basic', 'gaussian', 'sharpen'] as const) for (const cell of [{ tier: 'S2' as const, maskEnabled: false }, { tier: 'S3' as const, maskEnabled: true }, { tier: 'S3' as const, maskEnabled: false }]) {
      it(`preserves ${cell.tier} maskEnabled=${cell.maskEnabled} recipe=${recipe} through two exact Keeps/Undo/Redo (RGBA8=${fallback})`, async () => {
        const page = await browser.newPage();
        try {
          await page.goto(host.url);
          const result = await runFixture(page, { ...cell, recipe, fallback, action: 'history' });
          expect(result.code).toBe('history');
          if (result.code !== 'history') throw new Error('Unexpected fixture outcome');
          expect(result.sourceTier).toBe(cell.tier); expect(result.float).toBe(!fallback); expect(result.count).toBe(2); expect(result.previewHistoryCount).toBe(0);
          expect(result.sourceUnchanged).toBe(true); expect(result.preserved).toBe(true);
          expect(result.baselineResourcesRetained).toBe(true); expect(result.afterHistoryResourcesRetained).toBe(true);
          expect(result.firstIds).toEqual(result.secondIds); expect(lasting(result.firstEffects)).toEqual(lasting(result.secondEffects));
          const ownedCount = recipe === 'basic' ? 2 : 6;
          expect(result.firstEffects!.map(effects => effects.length)).toEqual(cell.tier === 'S2' ? [8 + ownedCount] : [4, 4, ownedCount]);
          expect(result.types).toEqual(cell.tier === 'S2' ? ['raster'] : ['raster', 'raster', 'adjustment']);
          expect(result.firstEvidenceProven).toBe(true); expect(result.secondEvidenceProven).toBe(true);
          expect(result.firstOperationsMatch).toBe(true); expect(result.firstPixels).toEqual(result.expectedFirst);
          expect(result.secondOperationsMatch).toBe(true); expect(result.secondPixels).toEqual(result.expectedSecond);
          expect(result.firstPixels).not.toEqual(result.secondPixels);
          expect(result.undoSecond).toEqual(result.firstPixels); expect(result.undoFirst).toEqual(result.baselinePixels);
          expect(result.redoFirst).toEqual(result.firstPixels); expect(result.redoSecond).toEqual(result.secondPixels);
          expect(result.undoModel).toBe(result.originalLayers); expect(result.recoveries).toEqual([]);
        } finally { await page.close(); }
      }, 60_000);
    }
    for (const action of ['nonopaque-base', 'missing-mask', 'wrong-mask-size', 'mutate-raster', 'mutate-mask', 'manual-pending'] as const) {
      it(`refuses ${action} without replacing actual S3 source work (RGBA8=${fallback})`, async () => {
        const page = await browser.newPage();
        try {
          await page.goto(host.url);
          const result = await runFixture(page, { tier: 'S3', maskEnabled: false, fallback, action });
          if (action === 'nonopaque-base' || action === 'missing-mask' || action === 'wrong-mask-size') {
            expect(result.code).toBe('admission');
            if (result.code !== 'admission') throw new Error('Unexpected admission outcome');
            expect(result.admitted).toBe(false); expect(result.sourceUnchanged).toBe(true);
            expect(result.historyCount).toBe(0); expect(result.shown).toBe(0);
          } else if (action === 'manual-pending') {
            expect(result.code).toBe('manual');
            if (result.code !== 'manual') throw new Error('Unexpected manual outcome');
            expect(result.result).toBe('refused'); expect(result.sameDocument).toBe(true);
            expect(result.name).toBe('Manual work retained'); expect(result.historyCount).toBe(1);
          } else {
            expect(result.code).toBe('mutation');
            if (result.code !== 'mutation') throw new Error('Unexpected mutation outcome');
            expect(result.frameCurrent).toBe(false); expect(result.keepCode).toBe('refused');
            expect(result.historyCount).toBe(0); expect(result.unchangedModel).toBe(true); expect(result.retainedChangedPixels).toBe(true);
          }
        } finally { await page.close(); }
      }, 60_000);
    }
  }
});
