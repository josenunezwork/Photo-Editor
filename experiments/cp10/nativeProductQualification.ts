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
import { observeNativeProductAllocations } from './nativeProductAccounting';

export interface NativeProductScenario { width: number; height: number; fallback: boolean; cycles: number; }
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
        isCurrent: () => renderer.creativeNativeCaptureIsCurrent(capture), readTileInto: (tile, target, lease) => renderer.readCreativeNativeCaptureTileInto(capture, { tile, target, lease, pool, signal: controller.signal, isCurrent: () => true }) });
      if (!result) throw new Error('Independent native oracle digest failed'); oracleReservedBytes = Math.max(oracleReservedBytes, result.reservedWorkingBytes); return result.sourceDigest;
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
        if (resource.kind === 'duplicate-raster') { if (!renderer.copyLayerTexture(resource.sourceLayerId, resource.layerId)) return { code: 'unavailable' }; }
        else renderer.resources.uploadMaskData(resource.layerId, resource.width, resource.height, resource.data);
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
    if (!adapter) return { code: 'refused' as const, input, gpu, timings, uploadBytes, native: renderer.creativeNativeAllocationStats(), observation: observation.snapshot(), historyCount: useEditorStore.getState().history.undoStack.length, sourceUnchanged: JSON.stringify(source) === sourceModel };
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
      const staged = await prepare(temperature); if (staged.result.code !== 'draft-ready') throw new Error(`Native preparation refused: ${staged.result.reason}`);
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
      initialDigest, keptDigests, cancellation: cancelledStage.result.code, nativeReadCancellation: nativeReadCancellationEntered ? nativeCancelledStage.result.code : 'unavailable', uploadBytes, oracleReservedBytes, historyBytes: history.estimatedMemoryBytes, declaredDocumentBytes,
      native: renderer.creativeNativeAllocationStats(), observation: observation.snapshot(), limits: { documentTabBytes: MAX_DOCUMENT_TAB_SESSION_BYTES, sessionBytes: MAX_DOCUMENT_TABS_SESSION_BYTES, proofBytes: 512 * 1024 * 1024 },
      qualification: 'Actual native adapter, compositor and History; reduced-resolution preview, public Ask UI and driver/RSS measurement are separate.' };
  } finally {
    adapter?.dispose(); useEditorStore.getState().setDocument(null); renderer.dispose(); const after = observation.snapshot(); observation.restore(); canvas.remove();
    requireTrue(after.textures === 0 && after.liveBytes === 0, 'Native renderer teardown leaked allocations'); gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
