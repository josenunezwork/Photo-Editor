import { startModuleBrowser } from '@/test/moduleBrowser';
import { type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

type Recipe = 'blur' | 'exposure' | 'temperature' | 'brightness' | 'vibrance';
async function qualify(page: Page, fallback: boolean, recipe: Recipe) {
  return page.evaluate(async ({ fallback, recipe }) => {
    const started = performance.now();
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
    type Model = import('@/model/Document').Document;
    const width = 2000, height = 1500, count = width * height;
    const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };
    const timings: Record<string, number> = {};
    const readbacks = { native: 0, nativeBytes: 0, oracle: 0, oracleBytes: 0 };
    const audits: { label: string; created: number; deleted: number; liveTextures: number; liveBytes: number; peakTextures: number; peakBytes: number }[] = [];
    let combinedVerificationPeakBytes = 0;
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
      const attempt: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentAttemptV1 = {
        sessionId: 'subject-session', assignmentId: 'subject-assignment', intentRevision: 1, workEpoch: 1,
        attemptId: 'subject-attempt', source: owner.getSource(), parentBranchId: null, origin: 'local' };
      const alpha = new Uint8Array(count);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const distance = Math.hypot((x - width / 2) / (width / 5), (y - height / 2) / (height / 3));
        alpha[y * width + x] = Math.round(255 * Math.max(0, Math.min(1, (distance - 0.9) / 0.2)));
      }
      const accepted = await owner.adoptLocalSubjectBackground({ attempt, target: 'background', alpha8: alpha }, new AbortController().signal);
      if (accepted.code !== 'accepted') throw new Error(`Adoption: ${accepted.reason}`);
      const scope = { kind: 'region' as const, regionId: accepted.region.regionId };
      const operation: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentOperationV1 = recipe === 'blur'
        ? { instanceId: 'treatment', scope, kind: 'gaussian-blur', stdDevMilliPixels: 4000 }
        : recipe === 'exposure' ? { instanceId: 'treatment', scope, kind: 'exposure', exposureMilliEv: -500 }
        : recipe === 'temperature' ? { instanceId: 'treatment', scope, kind: 'temperature', temperaturePermille: 200, tintPermille: 0 }
        : recipe === 'brightness' ? { instanceId: 'treatment', scope, kind: 'brightness-contrast', brightnessPermille: 200, contrastPermille: 0 }
        : { instanceId: 'treatment', scope, kind: 'vibrance', vibrancePermille: 0, saturationPermille: -500 };
      const graph: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentGraphV1 = {
        version: 'creative-assignment-graph-v1', sourceDigest: sourcePixels, regions: [accepted.region], protection: null,
        operations: [operation],
      };
      const draft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId, branchId: 'subject-branch', parentBranchId: null, intentRevision: 1, graph });
      if (!draft) throw new Error('Draft unavailable');
      const prepared = await owner.native.prepare(attempt, draft, new AbortController().signal);
      if (prepared.code !== 'draft-ready') throw new Error(`Preparation: ${prepared.reason}`);
      if (!preview) throw new Error('Preview missing');
      const draftOperations = JSON.stringify((preview as Model).layers.flatMap(layer => layer.effects.map(({ type, enabled, params }) => ({ type, enabled, params }))));
      const review = owner.preparePublicationReview(attempt, draft.branchId);
      if ('code' in review) throw new Error(`Review: ${review.reason}`);
      const kept = await owner.keep(review);
      if (kept.code !== 'committed') throw new Error(`Keep: ${kept.code}`);
      const keptDigest = await digest(main, store.useEditorStore.getState().document!);
      const operationsMatch = draftOperations === JSON.stringify(store.useEditorStore.getState().document!.layers.flatMap(layer => layer.effects.map(({ type, enabled, params }) => ({ type, enabled, params }))));
      assert(operationsMatch, 'Kept native operations and values must match the draft');
      assert(keptDigest !== sourcePixels, 'Kept treatment must change the source');
      assert(store.useEditorStore.getState().history.undoStack.length === 1, 'Keep must add one history entry');
      if (recipe === 'blur') {
        const successor = { ...attempt, intentRevision: 2, workEpoch: 2, attemptId: 'successor', source: owner.getSource(), parentBranchId: draft.branchId };
        const subjectAlpha = Uint8Array.from(alpha, value => 255 - value);
        const subject = await owner.adoptLocalSubjectBackground({ attempt: successor, target: 'subject', alpha8: subjectAlpha }, new AbortController().signal);
        if (subject.code !== 'accepted') throw new Error(`Successor adoption: ${subject.reason}`);
        const nextGraph: typeof graph = { ...graph, regions: [accepted.region, subject.region], operations: [operation,
          { instanceId: 'subject-light', scope: { kind: 'region', regionId: subject.region.regionId }, kind: 'exposure', exposureMilliEv: 400 }] };
        const nextDraft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId, branchId: 'successor-branch', parentBranchId: draft.branchId, intentRevision: 2, graph: nextGraph });
        if (!nextDraft) throw new Error('Successor draft unavailable');
        const admission = await owner.admitDraftGraph({ attempt: successor, draft: nextDraft }, new AbortController().signal);
        if (admission.code !== 'admitted') throw new Error(`Successor graph admission: ${admission.reason}`);
        const modelAdmission = await owner.admitDraftGraph({ attempt: { ...successor, origin: 'model' }, draft: nextDraft }, new AbortController().signal);
        assert(modelAdmission.code === 'refused', 'Model must not acquire the local blur capability');
      }
      store.useEditorStore.getState().undo();
      assert(await digest(main, store.useEditorStore.getState().document!) === sourcePixels, 'Undo must restore source pixels');
      sourceCurrent(); assert(recoveries.length === 0, 'Unexpected recovery');
      return { width, height, fallback, recipe, operationsMatch, keptDigest, sourcePixels, elapsedMs: performance.now() - started };
    } finally { adapter?.dispose(); store.useEditorStore.getState().setDocument(null); main.dispose(); }
  }, { fallback, recipe });
}

describe('Subject background native draft parity', () => {
  let browser: Browser;
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); browser = host.browser; }, 180_000);
  afterAll(async () => { await host?.close(); });
  for (const fallback of [false, true]) for (const recipe of ['blur', 'exposure', 'temperature', 'brightness', 'vibrance'] as const) it(`3MP ${recipe} draft, Keep and Undo (RGBA8=${fallback})`, async () => {
    const page = await browser.newPage();
    try { await page.goto(host.url); const result = await qualify(page, fallback, recipe); console.info('SUBJECT_BACKGROUND_3MP', JSON.stringify(result)); expect(result.operationsMatch).toBe(true); }
    finally { await page.close(); }
  }, 900_000);
});
