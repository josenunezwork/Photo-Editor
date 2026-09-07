import { Compositor } from '@/engine/Compositor';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, createAdjustmentLayer } from '@/model/Layer';
import { estimateDocumentRetainedBytes, MAX_DOCUMENT_TAB_SESSION_BYTES, MAX_DOCUMENT_TABS_SESSION_BYTES } from '@/lib/document/documentTabs';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createCreativePartnerCandidateAdapterV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createCreativePartnerProofBufferPoolV1 } from '@/lib/automation/agent/creativePartner/resources/proofBufferPool';
import { digestCreativePartnerNativeSourceV1 } from '@/lib/automation/agent/creativePartner/resources/nativeSourceDigest';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import type { CreativeAssignmentOperationV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { observeCreativeProofCarriersV1, observeNativeProductAllocations } from './nativeProductAccounting';

export interface NativeProductScenario { width: number; height: number; fallback: boolean; cycles: number; }
/** The streamed-coverage counters this harness copies out of the digest's own refuse-unless-complete accounting. */
export type NativeStreamedCoverageV1 = Readonly<{
  tileCount: number; examinedBytes: number; examinedChannels: number; expectedTiles: number; expectedBytes: number;
}>;
const requireTrue = (value: unknown, label: string): void => { if (!value) throw new Error(label); };
const paint = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/** Real native adapter and History; this harness is not the mounted public Ask UI. */
export async function qualifyNativeProduct(input: NativeProductScenario) {
  const { width, height, fallback, cycles } = input;
  const canvas = document.createElement('canvas'); canvas.width = 800; canvas.height = 600;
  canvas.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;z-index:2147483647;background:#181818'; document.body.appendChild(canvas);
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false })!;
  requireTrue(gl, 'WebGL2 unavailable');
  const extension = gl.getExtension.bind(gl); if (fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
  const debug = gl.getExtension('WEBGL_debug_renderer_info'); const gpu = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const observation = observeNativeProductAllocations(gl), renderer = new Compositor(canvas);
  const layer = createRasterLayer({ id: 'cp10-source', name: 'Photo', width, height });
  const source = createDocument({ id: 'cp10-product', name: 'Resource qualification photo', width, height, layers: [layer], activeLayerId: layer.id });
  // Real full-resolution opaque upload; allocation is explicitly recorded separately from native proof.
  const uploadBytes = width * height * 4;
  let upload: Uint8Array | null = Uint8Array.from({ length: uploadBytes }, (_, index) => index % 4 === 3 ? 255 : 17 + (index * 31 + Math.floor(index / 4 / width) * 19) % 219);
  renderer.uploadPixelsToLayer(layer.id, width, height, upload); upload = null;
  useEditorStore.getState().setDocument(source);
  const sourceModel = JSON.stringify(source), sourceWitness = renderer.captureLayerResourceWitness(layer.id, width, height);
  const bridge = { copyLayerChecked: (from: string, to: string) => renderer.copyLayerTexture(from, to),
    createMask: (target: import('@/model/Layer').Layer, fill: number) => renderer.createMask(target, fill),
    uploadMask: (id: string, w: number, h: number, data: Float32Array) => renderer.resources.uploadMaskData(id, w, h, data),
    readMaskPixels: (target: import('@/model/Layer').Layer) => renderer.readMaskPixelsSrgb(target),
    disposeLayer: (id: string) => renderer.disposeLayerResource(id) } as unknown as LayerResourceBridge;
  let preview: Document | null = null, liveFrame: DisplayedTransientFrameV1 | null = null;
  let sequence = 0, token = '', clearCallback: (() => void) | null = null;
  const temporary = new Set<string>(); let adapter: Awaited<ReturnType<typeof createCreativePartnerCandidateAdapterV1>> = null;
  const timings: Record<string, number> = {}, lifecycle: unknown[] = [], progressive: unknown[] = [];
  let stageStarted = 0, stagePending = false, firstPaintMs: number | null = null, cancelAtDisplay: AbortController | null = null;
  const fixtureStarted = performance.now(); let oracleReservedBytes = 0;
  /**
   * Streamed-coverage receipt. `digestCreativePartnerNativeSourceV1` refuses unless it examined every
   * byte of every tile, so recording its own counters here is the coverage evidence for this size:
   * `examinedBytes === width * height * bytesPerPixel` and `tileCount === ceil(w/256) * ceil(h/256)`.
   *
   * Held in a box, not a `let`: `readExact` below writes it from inside a closure, so control-flow
   * analysis would narrow a `let` to `null` at the receipt site and type the receipt's `coverage`
   * field — which `cp10-product.agent-run.browser.spec.ts` asserts on — as `never`.
   */
  const streamed: { coverage: NativeStreamedCoverageV1 | null } = { coverage: null };
  let cancelAtNativeRead: AbortController | null = null, nativeReadCancellationEntered = false;
  const readNativeTile = renderer.readCreativeNativeCaptureTileInto.bind(renderer);
  renderer.readCreativeNativeCaptureTileInto = async (ticket, read) => {
    const result = await readNativeTile(ticket, read);
    if (cancelAtNativeRead) { nativeReadCancellationEntered = true; cancelAtNativeRead.abort(); }
    return result;
  };
  const readExact = async (model: Document) => {
    observation.phase('oracle'); const controller = new AbortController(), pool = createCreativePartnerProofBufferPoolV1()!;
    const capture = await renderer.openCreativeNativeCapture(model, { signal: controller.signal, isCurrent: () => true, maxRetainedBytes: 512 * 1024 * 1024 });
    if (!capture) throw new Error('Independent native oracle capture unavailable');
    try {
      const result = await digestCreativePartnerNativeSourceV1({ capture, pool, signal: controller.signal,
        isCurrent: () => renderer.creativeNativeCaptureIsCurrent(capture), readTileInto: async (tile, target, lease) => await renderer.readCreativeNativeCaptureTileInto(capture, { tile, target, lease, pool, signal: controller.signal, isCurrent: () => true }) && tile.width * tile.height });
      if (!result) throw new Error('Independent native oracle digest failed'); oracleReservedBytes = Math.max(oracleReservedBytes, result.reservedWorkingBytes);
      streamed.coverage = Object.freeze({ tileCount: result.tileCount, examinedBytes: result.examinedBytes, examinedChannels: result.examinedChannels,
        expectedTiles: Math.ceil(width / 256) * Math.ceil(height / 256), expectedBytes: width * height * (capture.storage === 'rgba8' ? 4 : 16) });
      return result.sourceDigest;
    } finally { renderer.releaseCreativeNativeCapture(capture); pool.dispose(); }
  };
  const dependencies = {
    expectedDocument: source, nativeStrategy: 'masked-adjustment-v1' as const, compiler: CREATIVE_ASSIGNMENT_COMPILER_V1,
    ownerToken: 'cp10-native-product', presentation: { visualLabel: 'Resource qualification', announceShown: 'Shown', announceCleared: 'Cleared' },
    readEnvironment: () => { const state = useEditorStore.getState(); return state.document ? { document: state.document, history: state.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
    liveFrame: () => liveFrame, markDirty: () => undefined, onRecovery: () => { throw new Error('Native recovery required'); },
    onDisplayedPreview(event: { attempt: CreativeAssignmentAttemptV1; draft: CreativeAssignmentDraftV1; frame: CreativeAssignmentFrameV1; isCurrent: () => boolean }) {
      requireTrue(stagePending && event.frame.quality === 'progressive' && event.isCurrent(), 'Invalid progressive event');
      requireTrue(!adapter?.isFrameCurrent(event.frame), 'Progressive frame received final frame authority');
      const review = adapter?.preparePublicationReview(event.attempt, event.draft.branchId);
      requireTrue(review && 'code' in review, 'Progressive event became Keep-ready');
      progressive.push({ elapsedMs: performance.now() - stageStarted, frameId: event.frame.frameId, branchId: event.frame.branchId, keepUnavailable: true });
    },
    previewTransientDocument: ((request) => {
      if (request.kind === 'show') { preview = request.previewDocument; token = `cp10-lease-${++sequence}`; clearCallback = () => request.onCleared?.('owner-cleared'); return { code: 'shown', leaseToken: token }; }
      if (request.leaseToken !== token) return { code: 'stale' };
      for (const id of temporary) renderer.disposeLayerResource(id); temporary.clear(); preview = null; liveFrame = null;
      const callback = clearCallback; clearCallback = null; callback?.(); return { code: 'cleared' };
    }) as import('@/ui/canvas/CanvasActionsContext').CanvasActions['previewTransientDocument'],
    previewTransientResources: ((request) => {
      if ('kind' in request) return { code: 'released' };
      for (const resource of request.resources) { temporary.add(resource.layerId);
        // `CreativeAssignmentResourcePlanEntryV1` is `mask-only | frozen-reference` since the raster
        // carrier was retired, so a named-bytes mask is the only transient kind the assignment adapter
        // can plan. Any other kind is a plan this harness does not model: refuse it, never copy a raster.
        if (resource.kind !== 'mask') return { code: 'unavailable' };
        renderer.resources.uploadMaskData(resource.layerId, resource.width, resource.height, resource.data);
      }
      return { code: 'installed', installedLayerIds: [...temporary] };
    }) as import('@/ui/canvas/CanvasActionsContext').CanvasActions['previewTransientResources'],
    async awaitDisplayedTransientFrame(ownerToken: string, leaseToken: string) {
      await paint(); if (!preview || leaseToken !== token) return null;
      renderer.invalidate(); renderer.render(preview, { zoom: Math.min(800 / width, 600 / height), panX: 0, panY: 0 }, { width: 800, height: 600, dpr: 1 });
      await paint(); firstPaintMs ??= performance.now() - stageStarted;
      liveFrame = Object.freeze({ lease: Object.freeze({}), ownerToken, leaseToken, frameSequence: sequence, documentId: source.id,
        sourceRevision: useEditorStore.getState().document!.revision, transientRenderRevision: -sequence - 1 });
      cancelAtDisplay?.abort(); return liveFrame;
    },
  };
  try {
    observation.phase('admission'); const started = performance.now(); adapter = await createCreativePartnerCandidateAdapterV1(dependencies); timings.admissionMs = performance.now() - started;
    if (!adapter) return { code: 'refused' as const, input, gpu, timings, uploadBytes,
      refusal: Object.freeze({ stage: 'admission', reason: 'capacity' as const }), native: renderer.creativeNativeAllocationStats(),
      observation: observation.snapshot(), historyCount: useEditorStore.getState().history.undoStack.length,
      sourceUnchanged: JSON.stringify(source) === sourceModel };
    const owner = adapter, initialDigest = owner.getSource().sourceDigest;
    requireTrue(await readExact(source) === initialDigest, 'Initial source SHA mismatch');
    let revision = 0, parentBranchId: string | null = null;
    const prepare = async (temperature: number, signal = new AbortController().signal) => {
      const next = ++revision;
      const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: initialDigest,
        operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 },
          { instanceId: 'temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: temperature, tintPermille: 0 }], regions: [], protection: null };
      const attempt: CreativeAssignmentAttemptV1 = { sessionId: 'cp10-session', assignmentId: 'cp10-assignment', intentRevision: next, workEpoch: next,
        attemptId: `cp10-attempt-${next}`, source: owner.getSource(), parentBranchId, origin: 'local' };
      const draft = await createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId, branchId: `cp10-branch-${next}`, parentBranchId, intentRevision: next, graph });
      if (!draft) throw new Error('Draft rejected'); observation.phase('prepare'); stageStarted = performance.now(); stagePending = true; firstPaintMs = null;
      try { const result = await owner.native.prepare(attempt, draft, signal); return { attempt, draft, result, elapsedMs: performance.now() - stageStarted, firstPaintMs }; }
      finally { stagePending = false; }
    };
    // Repeated real preparation/release must plateau without growing History or native captures.
    let stableBytes: number | null = null;
    for (let cycle = 0; cycle < cycles; cycle++) {
      const staged = await prepare(cycle % 2 ? 40 : 180); requireTrue(staged.result.code === 'draft-ready', `Cycle ${cycle} refused`);
      owner.native.release(staged.attempt); await paint(); const stats = renderer.creativeNativeAllocationStats();
      stableBytes ??= stats.estimatedMainTextureBytes; requireTrue(stats.estimatedMainTextureBytes === stableBytes && stats.captures.captures === 0, 'Transient lifecycle grew native allocations');
      requireTrue(useEditorStore.getState().history.undoStack.length === 0, 'Preview cycle mutated History');
      lifecycle.push({ cycle, elapsedMs: staged.elapsedMs, firstPaintMs: staged.firstPaintMs, native: stats, observation: observation.snapshot() });
    }
    const cancelled = new AbortController(); cancelAtDisplay = cancelled; const cancelledStage = await prepare(120, cancelled.signal); cancelAtDisplay = null;
    requireTrue(cancelledStage.result.code === 'refused' && useEditorStore.getState().history.undoStack.length === 0, 'Display cancellation published or settled');
    requireTrue(renderer.creativeNativeAllocationStats().captures.captures === 0, 'Cancellation retained native captures');
    const nativeCancelled = new AbortController(); cancelAtNativeRead = nativeCancelled; const nativeCancelledStage = await prepare(110, nativeCancelled.signal); cancelAtNativeRead = null;
    if (nativeReadCancellationEntered) requireTrue(nativeCancelledStage.result.code === 'refused', 'Mid-read cancellation settled');
    owner.native.release(nativeCancelledStage.attempt);
    requireTrue(useEditorStore.getState().history.undoStack.length === 0 && renderer.creativeNativeAllocationStats().captures.captures === 0, 'Mid-read cancellation leaked or published');
    const expected = async (temperature: number) => {
      const model = structuredClone(source); model.layers.push(createAdjustmentLayer({ id: 'oracle-adjustment', name: 'Oracle', width, height,
        effects: [{ id: 'oracle-exposure', type: 'exposure', params: { exposure: 0.25, blackLevel: 0 }, enabled: true },
          { id: 'oracle-temperature', type: 'color-temperature', params: { temperature: temperature / 1000, tint: 0 }, enabled: true }] }));
      return readExact(model);
    };
    const keptDigests: string[] = [];
    for (const temperature of [180, 40]) {
      const staged = await prepare(temperature);
      // A refused preparation is a real product outcome at this size, not a harness failure: record it
      // as a receipt with the reason so a size the tree does not yet admit still leaves evidence.
      if (staged.result.code !== 'draft-ready') return { code: 'refused' as const, input, gpu, timings, uploadBytes,
        refusal: Object.freeze({ stage: 'prepare', reason: staged.result.reason }), native: renderer.creativeNativeAllocationStats(),
        observation: observation.snapshot(), historyCount: useEditorStore.getState().history.undoStack.length,
        sourceUnchanged: JSON.stringify(source) === sourceModel };
      parentBranchId = staged.result.draft.branchId; const expectedDigest = await expected(temperature);
      requireTrue(preview && await readExact(preview) === expectedDigest, 'Preview differs from independent native document');
      const review = owner.preparePublicationReview(staged.attempt, staged.result.draft.branchId); if ('code' in review) throw new Error('Publication review unavailable');
      observation.phase('keep'); const keepStarted = performance.now(); const kept = await owner.keep(review); requireTrue(kept.code === 'committed', 'Keep failed');
      timings[`keep${keptDigests.length + 1}Ms`] = performance.now() - keepStarted; timings[`prepare${keptDigests.length + 1}Ms`] = staged.elapsedMs;
      if (staged.firstPaintMs !== null) timings[`visible${keptDigests.length + 1}Ms`] = staged.firstPaintMs;
      requireTrue(await readExact(useEditorStore.getState().document!) === expectedDigest, 'Keep differs from checked native output'); keptDigests.push(expectedDigest);
    }
    requireTrue(useEditorStore.getState().history.undoStack.length === 2, 'Keep did not create exactly two History entries');
    owner.dispose(); adapter = null;
    for (const [action, expectedDigest] of [['undo', keptDigests[0]], ['undo', initialDigest], ['redo', keptDigests[0]], ['redo', keptDigests[1]]] as const) {
      observation.phase('history'); const started = performance.now(); useEditorStore.getState()[action](); requireTrue(await readExact(useEditorStore.getState().document!) === expectedDigest, `Exact ${action} parity failed`);
      timings.historyMs = (timings.historyMs ?? 0) + performance.now() - started;
    }
    requireTrue(sourceWitness && renderer.layerResourceWitnessMatches(sourceWitness) && JSON.stringify(source) === sourceModel, 'Original resource/model changed');
    const history = useEditorStore.getState().history;
    const declaredDocumentBytes = estimateDocumentRetainedBytes(useEditorStore.getState().document!);
    requireTrue(declaredDocumentBytes + history.estimatedMemoryBytes <= MAX_DOCUMENT_TAB_SESSION_BYTES, 'Retained document plus History exceeds tab allowance');
    return { code: 'qualified' as const, input, gpu, timings: { ...timings, fixtureMs: performance.now() - fixtureStarted }, progressive, lifecycle,
      initialDigest, keptDigests, coverage: streamed.coverage, cancellation: cancelledStage.result.code, nativeReadCancellation: nativeReadCancellationEntered ? nativeCancelledStage.result.code : 'unavailable', uploadBytes, oracleReservedBytes, historyBytes: history.estimatedMemoryBytes, declaredDocumentBytes,
      native: renderer.creativeNativeAllocationStats(), observation: observation.snapshot(), limits: { documentTabBytes: MAX_DOCUMENT_TAB_SESSION_BYTES, sessionBytes: MAX_DOCUMENT_TABS_SESSION_BYTES, proofBytes: 512 * 1024 * 1024 },
      qualification: 'Actual native adapter, compositor and History; reduced-resolution preview, public Ask UI and driver/RSS measurement are separate.' };
  } finally {
    adapter?.dispose(); useEditorStore.getState().setDocument(null); renderer.dispose(); const after = observation.snapshot(); observation.restore(); canvas.remove();
    requireTrue(after.textures === 0 && after.liveBytes === 0, 'Native renderer teardown leaked allocations'); gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/* ------------------------------------------------------------------------------------------------
 * Per-path CPU proof-carrier measurement for `creativePreservationAllocationBudgetV1`.
 *
 * The budget is a CPU carrier envelope, so this walks each production proof path with the real
 * adapter, real Compositor and real graph compiler, and records what that path actually allocates
 * and how much of it is simultaneously reachable. Nothing here changes admission: a path the
 * current budget refuses is reported as `refused`, never bypassed.
 * ---------------------------------------------------------------------------------------------- */

export type CreativeProofPathV1 = 'whole-photo-stream' | 'region-carrier-proof' | 'masked-stage-proof'
  | 'frozen-protection' | 'manual-capture' | 'provider-capture' | 'comparison-capture' | 'region-registry-proof';
export interface CreativeProofPathScenarioV1 { width: number; height: number; fallback: boolean; path: CreativeProofPathV1 }

/** Real adapter, real proof, real History. Bytes are accounted allocations, never process RSS. */
export async function measureCreativeProofPathV1(input: CreativeProofPathScenarioV1) {
  const { width, height, fallback, path } = input;
  const count = width * height;
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; document.body.appendChild(canvas);
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
  if (!gl) throw new Error('WebGL2 unavailable');
  const extension = gl.getExtension.bind(gl);
  if (fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
  const textures = observeNativeProductAllocations(gl);
  const carriers = observeCreativeProofCarriersV1(gl);
  const renderer = new Compositor(canvas);
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  if (renderer.deepColorReadbackSupported() === fallback) throw new Error('Requested native backend unavailable');
  const carrierBytes = count * (storage === 'rgba16f-float32' ? 16 : 4);
  const layer = createRasterLayer({ id: 'measure-source', name: 'Photo', width, height });
  const source = createDocument({ id: 'cp-measure', name: 'Proof accounting photo', width, height, layers: [layer], activeLayerId: layer.id });
  const sourceModel = JSON.stringify(source);
  let upload: Uint8Array | null = Uint8Array.from({ length: count * 4 }, (_, index) => index % 4 === 3 ? 255 : 13 + (index * 29) % 229);
  renderer.uploadPixelsToLayer(layer.id, width, height, upload); upload = null;
  useEditorStore.getState().setDocument(source);
  const bridge = { copyLayerChecked: (from: string, to: string) => renderer.copyLayerTexture(from, to),
    createMask: (target: import('@/model/Layer').Layer, fill: number) => renderer.createMask(target, fill),
    uploadMask: (id: string, w: number, h: number, data: Float32Array) => renderer.resources.uploadMaskData(id, w, h, data),
    readMaskPixels: (target: import('@/model/Layer').Layer) => renderer.readMaskPixelsSrgb(target),
    disposeLayer: (id: string) => renderer.disposeLayerResource(id) } as unknown as LayerResourceBridge;
  let preview: Document | null = null, liveFrame: DisplayedTransientFrameV1 | null = null;
  let sequence = 0, token = '', clearCallback: (() => void) | null = null;
  const temporary = new Set<string>(); const recoveries: string[] = [];
  const stages: { stage: string; liveBytes: number; liveCarriers: number; allocatedBytes: number }[] = [];
  const mark = async (stage: string) => {
    carriers.phase(stage); textures.phase(stage);
    const sample = await carriers.settle(stage);
    stages.push({ stage, liveBytes: sample.liveBytes, liveCarriers: sample.liveCarriers, allocatedBytes: sample.allocatedBytes });
  };
  let adapter: Awaited<ReturnType<typeof createCreativePartnerCandidateAdapterV1>> = null;
  try {
    if (path === 'region-registry-proof') {
      // The registry path the Canvas host uses: four caller frames in, four detached clones retained.
      await mark('registry-before');
      carriers.autoSample(true);
      const frame = (role: string) => {
        renderer.invalidate();
        const pixels = renderer.captureCreativeNativeSnapshot(source, layer.id);
        if (!pixels) throw new Error('Registry frame capture unavailable');
        return { role, pixels };
      };
      const held = [frame('reference'), frame('outside'), frame('inside'), frame('candidate')];
      await mark('registry-four-frames-held');
      const clones = held.map(entry => ({ ...entry, pixels: { ...entry.pixels, data: entry.pixels.data.slice() } }));
      const alpha = new Uint8Array(count); const alphaClone = alpha.slice();
      await mark('registry-clones-retained');
      carriers.autoSample(false);
      return finish({ code: 'measured', detail: { framesHeld: held.length, clonesRetained: clones.length, alphaPlanes: [alpha.length, alphaClone.length] } });
    }
    adapter = await createCreativePartnerCandidateAdapterV1({
      expectedDocument: source, nativeStrategy: 'masked-adjustment-v1',
      compiler: CREATIVE_ASSIGNMENT_COMPILER_V1, ownerToken: 'cp-measure',
      presentation: { visualLabel: 'Proof accounting', announceShown: 'Shown', announceCleared: 'Cleared' },
      readEnvironment: () => { const state = useEditorStore.getState(); return state.document
        ? { document: state.document, history: state.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
      liveFrame: () => liveFrame, markDirty: () => undefined, onRecovery: () => recoveries.push('recovery'),
      previewTransientDocument(request) {
        if (request.kind === 'show') { preview = request.previewDocument; token = `measure-lease-${++sequence}`;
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
          // Same retired-carrier narrowing as `qualifyNativeProduct`: only a named-bytes mask is planned.
          if (resource.kind !== 'mask') return { code: 'unavailable' };
          if (renderer.layerResourceAbsent(resource.layerId)) {
            const target = preview?.layers.find(value => value.id === resource.layerId);
            if (!target) return { code: 'unavailable' };
            renderer.createMask(target, 0);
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
          sourceRevision: useEditorStore.getState().document!.revision, transientRenderRevision: -sequence - 1 });
        return liveFrame;
      },
    });
    if (!adapter) return finish({ code: 'refused', detail: { stage: 'admission' } });
    const owner = adapter;
    let revision = 0, parentBranchId: string | null = null;
    const admittedDigest = owner.getSource().sourceDigest;
    const request = async (temperaturePermille: number, regions: readonly CreativeAssignmentRegionV1[],
      protection: CreativeAssignmentGraphV1['protection'] = null) => {
      const n = ++revision;
      const operations: CreativeAssignmentOperationV1[] = [
        { instanceId: 'global-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 },
        { instanceId: 'global-temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille, tintPermille: 0 }];
      for (const region of regions) operations.push({ instanceId: `local-temperature-${region.regionId}`,
        scope: { kind: 'region', regionId: region.regionId }, kind: 'temperature', temperaturePermille: -120, tintPermille: 0 });
      const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: admittedDigest, operations, regions, protection };
      const attempt: CreativeAssignmentAttemptV1 = { sessionId: 'cp-measure-session', assignmentId: 'cp-measure-assignment',
        intentRevision: n, workEpoch: n, attemptId: `measure-attempt-${n}`, source: owner.getSource(), parentBranchId, origin: 'local' };
      const draft = await createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId, branchId: `measure-branch-${n}`, parentBranchId, intentRevision: n, graph });
      if (!draft) throw new Error(`Canonical graph ${n} refused`);
      const result = await owner.native.prepare(attempt, draft, new AbortController().signal);
      if (result.code !== 'draft-ready') return { code: 'refused' as const, reason: result.reason };
      parentBranchId = result.draft.branchId;
      return { code: 'prepared' as const, attempt, result };
    };
    const publish = async (prepared: { attempt: CreativeAssignmentAttemptV1; result: { draft: { branchId: string } } }) => {
      const review = owner.preparePublicationReview(prepared.attempt, prepared.result.draft.branchId);
      if ('code' in review) throw new Error(`Publication review: ${review.reason}`);
      const kept = await owner.keep(review);
      if (kept.code !== 'committed') throw new Error(`Keep: ${kept.code}`);
    };
    const adopt = async (frame: CreativeAssignmentFrameV1, regionId: string, alpha8: Uint8Array) => {
      const digest = reviewedSelectionAlpha8DigestV1(width, height, alpha8);
      if (!digest) throw new Error('Mask digest unavailable');
      const adopted = await owner.adoptRegion({ frame, alpha8, region: { regionId, acceptanceId: `${regionId}-accepted`,
        source: owner.getSource(), referenceBranchId: frame.branchId, referenceFrameId: frame.frameId, width, height,
        mapping: 'identity-v1', maskGeneration: 1, maskDigest: digest, provenance: 'drawn', polarity: 'edit-inside' } }, new AbortController().signal);
      // A refused adoption is an outcome of the path being walked, not a harness failure: reporting it
      // as `error` would hide which refusal reason the production guard actually returned.
      if (adopted.code !== 'accepted') return { code: 'refused' as const, reason: adopted.reason };
      return { code: 'accepted' as const, region: adopted.region };
    };
    const alphaFor = (offset: number) => Uint8Array.from({ length: count }, (_, index) => [0, 255, 32, 170, 0, 85, 255][(index + offset) % 7]!);

    await mark('setup');
    carriers.autoSample(true);
    if (path === 'whole-photo-stream') {
      await mark('stream-before');
      const prepared = await request(180, []);
      if (prepared.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare', reason: prepared.reason } });
      await mark('stream-prepared');
      await publish(prepared);
      await mark('stream-kept');
    } else if (path === 'region-carrier-proof') {
      const global = await request(180, []);
      if (global.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-global', reason: global.reason } });
      const region = await adopt(global.result.frame, 'measured-region', alphaFor(0));
      if (region.code === 'refused') return finish({ code: 'refused', detail: { stage: 'adopt-region', reason: region.reason } });
      await mark('region-before');
      const local = await request(180, [region.region]);
      if (local.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-region', reason: local.reason } });
      await mark('region-prepared');
      await publish(local);
      await mark('region-kept');
    } else if (path === 'masked-stage-proof') {
      const global = await request(180, []);
      if (global.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-global', reason: global.reason } });
      const adopted = [await adopt(global.result.frame, 'area-one', alphaFor(0)),
        await adopt(global.result.frame, 'area-two', alphaFor(2)), await adopt(global.result.frame, 'area-three', alphaFor(4))];
      const refusedAdoption = adopted.find(entry => entry.code === 'refused');
      if (refusedAdoption?.code === 'refused') return finish({ code: 'refused', detail: { stage: 'adopt-masked', reason: refusedAdoption.reason } });
      const regions = adopted.flatMap(entry => entry.code === 'accepted' ? [entry.region] : []);
      await mark('masked-before');
      const local = await request(180, regions);
      if (local.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-masked', reason: local.reason } });
      await mark('masked-prepared');
      await publish(local);
      await mark('masked-kept');
    } else if (path === 'frozen-protection') {
      const global = await request(180, []);
      if (global.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-global', reason: global.reason } });
      const adoptedRegion = await adopt(global.result.frame, 'protected-area', alphaFor(0));
      if (adoptedRegion.code === 'refused') return finish({ code: 'refused', detail: { stage: 'adopt-protection', reason: adoptedRegion.reason } });
      const region = adoptedRegion.region;
      const treated = await request(180, [region]);
      if (treated.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-treated', reason: treated.reason } });
      await publish(treated);
      await mark('protection-before-freeze');
      const frozen = await owner.freezeProtection({ region, committedBranchId: parentBranchId! }, new AbortController().signal);
      if (frozen.code !== 'frozen') return finish({ code: 'refused', detail: { stage: 'freeze', reason: frozen.reason } });
      await mark('protection-frozen');
      const protectedDraft = await request(-200, [region], frozen.protection);
      if (protectedDraft.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-protected', reason: protectedDraft.reason } });
      await mark('protection-proved');
      await publish(protectedDraft);
      await mark('protection-kept');
    } else if (path === 'manual-capture') {
      const global = await request(180, []);
      if (global.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-global', reason: global.reason } });
      await publish(global);
      const node = useEditorStore.getState().document!.layers[0]!.effects.find(value => value.type === 'color-temperature')!;
      useEditorStore.getState().setEffectParam(layer.id, node.id, 'temperature', 0.07);
      await mark('manual-before');
      const prepared = await owner.prepareManualDemonstration(1, new AbortController().signal);
      if (prepared.code !== 'prepared') return finish({ code: 'refused', detail: { stage: 'manual-prepare', reason: prepared.reason } });
      await mark('manual-prepared');
      const reconciled = await owner.acceptManualDemonstration(prepared, new AbortController().signal);
      if (reconciled.code !== 'reconciled') return finish({ code: 'refused', detail: { stage: 'manual-accept', reason: reconciled.reason } });
      await mark('manual-accepted');
    } else if (path === 'provider-capture') {
      const global = await request(180, []);
      if (global.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-global', reason: global.reason } });
      await mark('provider-before');
      const original = await owner.captureProviderImage({ attempt: global.attempt, role: 'original' }, new AbortController().signal);
      if (original.code !== 'captured') return finish({ code: 'refused', detail: { stage: 'provider-original', reason: original.reason } });
      await mark('provider-original');
      await publish(global);
      const derived = await owner.captureProviderImage({ attempt: { ...global.attempt, source: owner.getSource() }, role: 'derived',
        committedBranchId: global.result.draft.branchId }, new AbortController().signal);
      await mark('provider-derived');
      if (derived.code !== 'captured') return finish({ code: 'refused', detail: { stage: 'provider-derived', reason: derived.reason } });
    } else {
      const global = await request(180, []);
      if (global.code === 'refused') return finish({ code: 'refused', detail: { stage: 'prepare-global', reason: global.reason } });
      await mark('comparison-before');
      const compared = await owner.captureComparison(global.result.frame, new AbortController().signal, 0);
      if (compared.code !== 'captured') return finish({ code: 'refused', detail: { stage: 'comparison', reason: compared.reason } });
      await mark('comparison-captured');
    }
    carriers.autoSample(false);
    return finish({ code: 'measured', detail: { history: useEditorStore.getState().history.undoStack.length } });
  } catch (error) {
    carriers.autoSample(false);
    return finish({ code: 'error', detail: { message: error instanceof Error ? error.message : String(error) } });
  } finally {
    adapter?.dispose(); useEditorStore.getState().setDocument(null); renderer.dispose(); canvas.remove();
  }

  function finish(outcome: { code: 'measured' | 'refused' | 'error'; detail: Record<string, unknown> }) {
    const census = carriers.snapshot(); const gpu = textures.snapshot();
    carriers.restore(); textures.restore();
    const sourceUnchanged = JSON.stringify(source) === sourceModel;
    return { path, width, height, storage, carrierBytes, ...outcome, sourceUnchanged, recoveries: [...recoveries], stages,
      census: { collectable: census.collectable, peakLiveBytes: census.peakLiveBytes, peakLiveCarriers: census.peakLiveCarriers,
        allocatedBytes: census.allocatedBytes, allocations: census.allocations, byPhase: census.byPhase,
        peakLiveCarrierEquivalents: carrierBytes > 0 ? census.peakLiveBytes / carrierBytes : 0,
        peakLiveBytesPerPixel: count > 0 ? census.peakLiveBytes / count : 0 },
      gpu: { peakBytes: gpu.peakBytes, liveBytes: gpu.liveBytes, textures: gpu.textures, peakTextures: gpu.peakTextures } };
  }
}
