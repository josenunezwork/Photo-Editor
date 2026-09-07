import { chromium, type Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';
import { CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1 } from '@/lib/automation/agent/creativePartner/capabilityRelease';

/** Native adapter qualification. The mounted Canvas/Ask handoff is a separate CP19 browser gate. */
describe('Creative Partner native candidate, proof and history', () => {
  it.each([...([false, true].flatMap(masked => [false, true].flatMap(forceRgba8 => (['basic', 'gaussian', 'sharpen'] as const).map(recipe => ({ forceRgba8, recipe, masked, manual: false, protect: false }))))),
    ...[false, true].map(forceRgba8 => ({ forceRgba8, recipe: 'basic' as const, masked: false, manual: true, protect: false })),
    ...[false, true].map(forceRgba8 => ({ forceRgba8, recipe: 'basic' as const, masked: true, manual: false, protect: true }))])('qualifies native regional/history/capture behavior or refuses its closed-envelope limit ($recipe, RGBA8=$forceRgba8, masked=$masked, manual=$manual, protect=$protect)', async ({ forceRgba8, recipe, masked, manual, protect }) => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const result = await page.evaluate(async ({ fallback, recipe, masked, manual, protect }) => {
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
        const adapter = await native.createCreativePartnerCandidateAdapterV1({ expectedDocument: source, nativeStrategy: masked ? 'masked-adjustment-v1' : 'raster-carrier-v1', compiler: compiler.CREATIVE_ASSIGNMENT_COMPILER_V1,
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
              else {
                if (renderer.layerResourceAbsent(resource.layerId)) {
                  const layer = preview?.layers.find(value => value.id === resource.layerId);
                  if (!layer) return { code: 'unavailable' }; renderer.createMask(layer, 0);
                }
                renderer.resources.uploadMaskData(resource.layerId, resource.width, resource.height, resource.data);
              }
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
        const nativeSha = async (values: ArrayBufferView) => [...new Uint8Array(await crypto.subtle.digest('SHA-256',
          new Uint8Array(values.buffer, values.byteOffset, values.byteLength).slice()))].map(value => value.toString(16).padStart(2, '0')).join('');
        // The admitted source now streams through the capture lease. Its digest must remain the value
        // a whole-frame hash reports, for both the composited graph and the historical raw base layer.
        renderer.invalidate(); const nativeSourceFrame = renderer.captureCreativeNativeSnapshot(source);
        renderer.invalidate(); const rawBaseFrame = renderer.captureCreativeNativeSnapshot(source, 'base');
        if (!nativeSourceFrame || !rawBaseFrame) throw new Error('Source parity capture unavailable');
        if (await nativeSha(nativeSourceFrame.data) !== originalDigest) throw new Error('Streamed source digest differs from the whole-frame composite hash');
        if (await nativeSha(rawBaseFrame.data) !== originalDigest) throw new Error('Streamed source digest differs from the raw base-layer hash');
        let revision = 0;
        let parentBranchId: string | null = null;
        const request = async (temperature: number, region: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1 | readonly import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1[] | null, protection: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentGraphV1['protection'] = null) => {
          const n = ++revision;
          const regions: readonly import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1[] = region === null ? [] : 'regionId' in region ? [region] : region;
          const graph: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: originalDigest,
            operations: [{ instanceId: 'global-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 },
              ...(recipe !== 'basic' ? [{ instanceId: 'contrast', scope: { kind: 'whole-photo' as const }, kind: 'brightness-contrast' as const, brightnessPermille: 80, contrastPermille: -90 }] : []),
              { instanceId: 'global-temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: temperature, tintPermille: 0 },
              ...(recipe !== 'basic' ? [
                { instanceId: 'vibrance', scope: { kind: 'whole-photo' as const }, kind: 'vibrance' as const, vibrancePermille: 120, saturationPermille: -40 },
                { instanceId: 'clarity', scope: { kind: 'whole-photo' as const }, kind: 'clarity' as const, amountPermille: 110, radiusPixels: 2 },
                ...(recipe === 'gaussian' ? [{ instanceId: 'soften', scope: { kind: 'whole-photo' as const }, kind: 'gaussian-blur' as const, stdDevMilliPixels: 1250 }]
                  : [{ instanceId: 'detail', scope: { kind: 'whole-photo' as const }, kind: 'sharpen' as const, stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 30 }]),
              ] : []),
              ...regions.map(region => ({ instanceId: `local-temperature-${region.regionId}`, scope: { kind: 'region' as const, regionId: region.regionId }, kind: 'temperature' as const, temperaturePermille: region.regionId === 'region' ? -120 : region.regionId === 'region-2' ? -70 : -20, tintPermille: 0 }))],
            regions, protection };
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
          if (manual) {
            const review = adapter.preparePublicationReview(global.attempt, global.result.draft.branchId);
            if ('code' in review || (await adapter.keep(review)).code !== 'committed') throw new Error('Manual baseline Keep unavailable');
            const priorSource = adapter.getSource();
            // The kept whole-photo anchor digest is the streamed candidate proof. It must equal an
            // independent whole-frame hash of the published composite.
            renderer.invalidate(); const keptFrame = renderer.captureCreativeNativeSnapshot(store.useEditorStore.getState().document!);
            if (!keptFrame || await nativeSha(keptFrame.data) !== priorSource.sourceDigest) throw new Error('Streamed whole-photo proof digest differs from the whole-frame hash');
            const node = store.useEditorStore.getState().document!.layers[0]!.effects.find(value => value.type === 'color-temperature')!;
            store.useEditorStore.getState().setEffectParam('base', node.id, 'temperature', 0.07);
            const manualDocument = store.useEditorStore.getState().document!; const manualHistory = store.useEditorStore.getState().history;
            renderer.invalidate(); const manualNative = renderer.captureCreativeNativeSnapshot(manualDocument)!;
            const manualDigest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(manualNative.data.buffer, manualNative.data.byteOffset, manualNative.data.byteLength).slice()))]
              .map(value => value.toString(16).padStart(2, '0')).join('');
            const prepared = await adapter.prepareManualDemonstration(1, new AbortController().signal);
            if (prepared.code !== 'prepared') throw new Error(`Manual prepare: ${prepared.reason}`);
            const result = await adapter.acceptManualDemonstration(prepared, new AbortController().signal);
            if (result.code !== 'reconciled') throw new Error(`Manual accept: ${result.reason}`);
            const unchanged = store.useEditorStore.getState().document === manualDocument && store.useEditorStore.getState().history === manualHistory;
            const exactSource = result.source.sourceDigest === manualDigest && result.source.sourceDigest !== priorSource.sourceDigest;
            const current = prepared.isCurrent();
            const next = await request(40, null); const nextReview = adapter.preparePublicationReview(next.attempt, next.result.draft.branchId);
            if ('code' in nextReview || (await adapter.keep(nextReview)).code !== 'committed') throw new Error('Keep after manual reconciliation unavailable');
            const layersAfter = store.useEditorStore.getState().document!.layers;
            return { kind: 'manual-qualified' as const, unchanged, exactSource, current, immutableGraph: result.graph.sourceDigest === originalDigest,
              operation: result.graph.operations.find(value => value.instanceId === 'global-temperature'), historyCount: store.useEditorStore.getState().history.undoStack.length,
              nativeEffects: layersAfter[0]!.effects.map(value => ({ type: value.type, params: value.params })), recoveries };
          }

          const forgedFrameAccepted = adapter.isFrameCurrent({ ...global.result.frame });
          const capture = await adapter.captureComparison(global.result.frame, new AbortController().signal, 0);
          if (capture.code !== 'captured' || !preview) throw new Error('Native comparison capture refused');
          const captureOracle = renderer.readCompositePixelsSrgb(preview).data;
          const providerOriginal = await adapter.captureProviderImage({ attempt: global.attempt, role: 'original' }, new AbortController().signal);
          const providerReference = await adapter.captureProviderImage({ attempt: global.attempt, role: 'reference' }, new AbortController().signal);
          const providerDerived = await adapter.captureProviderImage({ attempt: global.attempt, role: 'derived', frame: global.result.frame }, new AbortController().signal);
          if (providerOriginal.code !== 'captured' || providerReference.code !== 'captured' || providerDerived.code !== 'captured') throw new Error('Provider native capture refused');
          const originalReferenceMatches = providerOriginal.part.digest === providerReference.part.digest;
          const derivedDiffers = providerDerived.part.digest !== providerReference.part.digest;
          const image = await createImageBitmap(await (await fetch(providerDerived.capture.dataUrl)).blob());
          const providerDimensions = [image.width, image.height]; image.close();
          const originalImage = await createImageBitmap(await (await fetch(providerOriginal.capture.dataUrl)).blob());
          const decodedCanvas = new OffscreenCanvas(width, height); const decodedContext = decodedCanvas.getContext('2d')!;
          decodedContext.drawImage(originalImage, 0, 0); originalImage.close();
          const decodedOriginal = decodedContext.getImageData(0, 0, width, height).data;
          const originalTopCornerError = Math.abs(decodedOriginal[0]! - pixels[0]!);
          const originalBottomCornerError = Math.abs(decodedOriginal[(height - 1) * width * 4]! - pixels[(height - 1) * width * 4]!);
          const captureMatches = capture.pixels.data.every((value, index) => value === captureOracle[index]);
          const alpha8 = Uint8Array.from({ length: width * height }, (_, i) => [0, 255, 32, 170, 0, 85, 255][i % 7]!);
          const adopted = await adapter.adoptRegion({ frame: global.result.frame, alpha8,
            region: { regionId: 'region', acceptanceId: 'accepted-region', source: global.attempt.source, referenceBranchId: global.result.draft.branchId,
              referenceFrameId: global.result.frame.frameId, width, height, mapping: 'identity-v1', maskGeneration: 1,
              maskDigest: maskDigest.reviewedSelectionAlpha8DigestV1(width, height, alpha8)!, provenance: 'drawn', polarity: 'edit-inside' } }, new AbortController().signal);
          if (adopted.code !== 'accepted') throw new Error(`Adoption: ${adopted.reason}`);
          alpha8.fill(255); // Neither the native preview nor History may share these caller bytes.
          let first: Awaited<ReturnType<typeof request>>;
          try { first = await request(180, adopted.region); }
          catch (error) {
            if (masked || fallback || recipe !== 'sharpen' || !(error instanceof Error) || error.message !== 'Preparation 2: proof-unavailable') throw error;
            renderer.invalidate();
            const nativeGlobal = renderer.captureCreativeNativeSnapshot({ ...source, layers: [{ ...source.layers[0]!, effects: [
              { id: 'range-exposure', type: 'exposure', params: { exposure: 0.25, blackLevel: 0 }, enabled: true, opacity: 1 },
              { id: 'range-contrast', type: 'brightness-contrast', params: { brightness: 0.08, contrast: -0.09 }, enabled: true, opacity: 1 },
              { id: 'range-temperature', type: 'color-temperature', params: { temperature: 0.18, tint: 0 }, enabled: true, opacity: 1 },
              { id: 'range-vibrance', type: 'vibrance', params: { vibrance: 0.12, saturation: -0.04 }, enabled: true, opacity: 1 },
              { id: 'range-clarity', type: 'clarity', params: { amount: 0.11, radius: 2 }, enabled: true, opacity: 1 },
              { id: 'range-sharpen', type: 'sharpen', params: { stdDev: 0.75, scale: 0.6, threshold: 0.03 }, enabled: true, opacity: 1 },
            ] }] });
            if (!nativeGlobal) throw new Error('Negative-range diagnostic unavailable');
            let minimum = Infinity;
            for (let index = 0; index < nativeGlobal.data.length; index++) if (index % 4 !== 3) minimum = Math.min(minimum, nativeGlobal.data[index]!);
            return { kind: 'closed-envelope-refusal' as const, minimum, count: store.useEditorStore.getState().history.undoStack.length,
              sourceUnchanged: store.useEditorStore.getState().document === source, recoveries };
          }
          const review = adapter.preparePublicationReview(first.attempt, first.result.draft.branchId);
          if ('code' in review) throw new Error(`Review: ${review.reason}`);
          const forgedReview = await adapter.keep({ ...review });
          const firstKeep = await adapter.keep(review);
          if (firstKeep.code !== 'committed') throw new Error(`Keep1: ${firstKeep.code}`);
          const firstPixels = read();
          if (protect) {
            const snapshots: number[][] = [firstPixels];
            const inspect = await request(180, adopted.region);
            const additional: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1[] = [];
            for (let number = 2; number <= 3; number++) {
              const bytes = Uint8Array.from({ length: width * height }, (_, index) => [0, 80, 128, 255][(index + number) % 4]!);
              const accepted = await adapter.adoptRegion({ frame: inspect.result.frame, alpha8: bytes, region: { ...adopted.region,
                regionId: `region-${number}`, acceptanceId: `region-${number}-accepted`, source: adapter.getSource(),
                referenceBranchId: inspect.result.draft.branchId, referenceFrameId: inspect.result.frame.frameId,
                maskDigest: maskDigest.reviewedSelectionAlpha8DigestV1(width, height, bytes)! } }, new AbortController().signal);
              if (accepted.code !== 'accepted') throw new Error(`Protection extra area: ${accepted.reason}`); additional.push(accepted.region);
            }
            const regions = [adopted.region, ...additional];
            const publish = async (value: Awaited<ReturnType<typeof request>>) => {
              const review = adapter.preparePublicationReview(value.attempt, value.result.draft.branchId);
              if ('code' in review || (await adapter.keep(review)).code !== 'committed') throw new Error('Protection publication unavailable');
              snapshots.push(read());
            };
            const treated = await request(180, regions); await publish(treated);
            renderer.invalidate(); const reference = renderer.captureCreativeNativeSnapshot(store.useEditorStore.getState().document!)!;
            const frozen = await adapter.freezeProtection({ region: adopted.region, committedBranchId: treated.result.draft.branchId }, new AbortController().signal);
            if (frozen.code !== 'frozen') throw new Error(`Freeze: ${frozen.reason}`);
            const protectedDraft = await request(-200, regions, frozen.protection); await publish(protectedDraft);
            const protectedDocument = store.useEditorStore.getState().document!; const protectedId = protectedDocument.layers[protectedDocument.layers.length - 1]!.id;
            renderer.invalidate(); const protectedNative = renderer.captureCreativeNativeSnapshot(protectedDocument)!;
            renderer.invalidate(); const currentOutside = renderer.captureCreativeNativeSnapshot({ ...protectedDocument, layers: protectedDocument.layers.slice(0, -1) })!;
            let endpointExact = true; let outsideChanged = false;
            for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
              const mask = [0, 255, 32, 170, 0, 85, 255][((height - 1 - y) * width + x) % 7]!;
              for (let channel = 0; channel < 3; channel++) {
                const index = (y * width + x) * 4 + channel;
                if (mask === 255 && protectedNative.data[index] !== reference.data[index]) endpointExact = false;
                if (mask === 0 && protectedNative.data[index] !== currentOutside.data[index]) endpointExact = false;
                if (mask === 0 && protectedNative.data[index] !== reference.data[index]) outsideChanged = true;
              }
            }
            const independentReference = frozen.protection.referenceFrameId !== adopted.region.referenceFrameId;
            const evidence = protectedDraft.result.evidence.map(value => value.channel === 'mechanical' ? value.kind : value.channel);
            if (!adapter.releaseProtection(frozen.protection)) throw new Error('Protection release unavailable');
            await publish(await request(20, regions)); const removed = renderer.layerResourceAbsent(protectedId);
            adapter.dispose(); const undo: number[][] = []; const redo: number[][] = [];
            for (let index = 0; index < 4; index++) { store.useEditorStore.getState().undo(); undo.push(read()); }
            for (let index = 0; index < 4; index++) { store.useEditorStore.getState().redo(); redo.push(read()); }
            return { kind: 'protection-qualified' as const, snapshots, undo, redo, sourcePixels, endpointExact, outsideChanged, independentReference, evidence, removed, recoveries };
          }

          const keptCapture = await adapter.captureProviderImage({ attempt: { ...first.attempt, source: adapter.getSource(), attemptId: 'after-keep-capture' },
            role: 'derived', committedBranchId: first.result.draft.branchId }, new AbortController().signal);
          if (keptCapture.code !== 'captured') throw new Error(`Kept capture: ${keptCapture.reason}`);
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
          let extra: { snapshots: number[][]; undo: number[][]; redo: number[][]; refinedIdChanged: boolean; retainedIdStable: boolean; removedAbsent: boolean } | null = null;
          if (masked && recipe === 'basic') {
            const inspect = await request(40, adopted.region);
            const adopt = async (regionId: string, generation: number, seed: number, frame: typeof inspect.result.frame) => {
              const bytes = Uint8Array.from({ length: width * height }, (_, i) => [0, 43, 128, 255, 201][(i + seed) % 5]!);
              const result = await adapter.adoptRegion({ frame, alpha8: bytes, region: { ...adopted.region, regionId,
                acceptanceId: `accepted-${regionId}-${generation}`, source: adapter.getSource(), referenceBranchId: frame.branchId,
                referenceFrameId: frame.frameId, maskGeneration: generation, maskDigest: maskDigest.reviewedSelectionAlpha8DigestV1(width, height, bytes)! } }, new AbortController().signal);
              if (result.code !== 'accepted') throw new Error(`Extra adoption: ${result.reason}`); bytes.fill(0); return result.region;
            };
            const secondRegion = await adopt('region-2', 1, 1, inspect.result.frame);
            const thirdRegion = await adopt('region-3', 1, 2, inspect.result.frame);
            const publish = async (value: Awaited<ReturnType<typeof request>>) => {
              const review = adapter.preparePublicationReview(value.attempt, value.result.draft.branchId);
              if ('code' in review) throw new Error(`Extra review: ${review.reason}`);
              const kept = await adapter.keep(review); if (kept.code !== 'committed') throw new Error(`Extra Keep: ${kept.code}`);
              return read();
            };
            const thirdPixels = await publish(await request(90, [adopted.region, secondRegion, thirdRegion]));
            const threeIds = store.useEditorStore.getState().document!.layers.map(layer => layer.id);
            const beforeRefine = await request(90, [adopted.region, secondRegion, thirdRegion]);
            const refined = await adopt('region', 2, 3, beforeRefine.result.frame);
            const fourthPixels = await publish(await request(90, [refined, secondRegion, thirdRegion]));
            const refinedIds = store.useEditorStore.getState().document!.layers.map(layer => layer.id);
            const fifthPixels = await publish(await request(-30, [refined, thirdRegion]));
            extra = { snapshots: [thirdPixels, fourthPixels, fifthPixels], undo: [], redo: [],
              refinedIdChanged: threeIds[1] !== refinedIds[1], retainedIdStable: threeIds[2] === refinedIds[2] && threeIds[3] === refinedIds[3],
              removedAbsent: renderer.layerResourceAbsent(refinedIds[2]!) };
            for (let i = 0; i < 3; i++) { store.useEditorStore.getState().undo(); extra.undo.push(read()); }
          }
          adapter.dispose();
          store.useEditorStore.getState().undo(); const undoSecond = read();
          store.useEditorStore.getState().undo(); const undoFirst = read();
          const absent = renderer.layerResourceAbsent(firstIds[1]!);
          store.useEditorStore.getState().redo(); const redoFirst = read();
          store.useEditorStore.getState().redo(); const redoSecond = read();
          if (extra) for (let i = 0; i < 3; i++) { store.useEditorStore.getState().redo(); extra.redo.push(read()); }
          return { kind: 'qualified' as const, float: renderer.deepColorReadbackSupported(), sourceUnchanged: JSON.stringify(source) === sourceModel,
            sourcePixels, firstPixels, secondPixels, undoSecond, undoFirst, redoFirst, redoSecond, absent, firstIds, secondIds,
            count, counts, extra, originalTopCornerError, originalBottomCornerError, originalReferenceMatches, derivedDiffers, providerDimensions, captureMatches, forgedFrameAccepted, forgedReview, repeated, evidenceKinds: second.result.evidence.map(e => e.channel === 'mechanical' ? e.kind : e.channel), recoveries };
        } finally { adapter.dispose(); store.useEditorStore.getState().setDocument(null); renderer.dispose(); }
      }, { fallback: forceRgba8, recipe, masked, manual, protect });
      if (result.kind === 'protection-qualified') {
        expect(result.endpointExact).toBe(true); expect(result.outsideChanged).toBe(true); expect(result.independentReference).toBe(true);
        expect(result.evidence).toEqual(['whole-photo-exact', 'preserve-complement', 'protected-reference']); expect(result.removed).toBe(true);
        expect(result.undo).toEqual([result.snapshots[2], result.snapshots[1], result.snapshots[0], result.sourcePixels]);
        expect(result.redo).toEqual(result.snapshots); expect(result.recoveries).toEqual([]); return;
      }
      if (result.kind === 'manual-qualified') {
        expect(result.unchanged).toBe(true); expect(result.exactSource).toBe(true); expect(result.current).toBe(true); expect(result.immutableGraph).toBe(true);
        expect(result.operation).toMatchObject({ temperaturePermille: 70 }); expect(result.historyCount).toBe(3);
        expect(result.nativeEffects).toEqual([{ type: 'exposure', params: { exposure: 0.25, blackLevel: 0 } }, { type: 'color-temperature', params: { temperature: 0.04, tint: 0 } }]);
        expect(result.recoveries).toEqual([]); return;
      }
      if (result.kind === 'closed-envelope-refusal') {
        expect(forceRgba8).toBe(false); expect(recipe).toBe('sharpen'); expect(result.minimum).toBeLessThan(0);
        expect(result.count).toBe(0); expect(result.sourceUnchanged).toBe(true); expect(result.recoveries).toEqual([]); return;
      }
      expect(result.float).toBe(!forceRgba8); expect(result.sourceUnchanged).toBe(true);
      expect(result.captureMatches).toBe(true); expect(result.forgedFrameAccepted).toBe(false); expect(result.forgedReview.code).toBe('refused'); expect(result.repeated.code).toBe('refused');
      expect(result.originalTopCornerError).toBeLessThanOrEqual(6); expect(result.originalBottomCornerError).toBeLessThanOrEqual(6);
      expect(result.originalReferenceMatches).toBe(true); expect(result.derivedDiffers).toBe(true); expect(result.providerDimensions).toEqual([9, 5]);
      expect(result.count).toBe(2); expect(result.counts).toEqual(masked ? recipe === 'basic' ? [2, 1] : [6, 1] : recipe === 'basic' ? [2, 3] : [6, 7]); expect(result.firstIds).toEqual(result.secondIds);
      expect(result.evidenceKinds).toEqual(['whole-photo-exact', 'preserve-complement']);
      expect(result.firstPixels).not.toEqual(result.secondPixels); expect(result.undoSecond).toEqual(result.firstPixels);
      expect(result.undoFirst).toEqual(result.sourcePixels); expect(result.redoFirst).toEqual(result.firstPixels); expect(result.redoSecond).toEqual(result.secondPixels);
      expect(result.absent).toBe(true); expect(result.recoveries).toEqual([]);
      if (masked && recipe === 'basic') {
        expect(result.extra).not.toBeNull(); const extra = result.extra!;
        expect(extra.refinedIdChanged).toBe(true); expect(extra.retainedIdStable).toBe(true); expect(extra.removedAbsent).toBe(true);
        expect(extra.undo).toEqual([extra.snapshots[1], extra.snapshots[0], result.secondPixels]);
        expect(extra.redo).toEqual(extra.snapshots);
      }
    } finally { await browser.close(); await server.close(); }
  }, 60_000);
});

/**
 * CP02 frozen protection at the 3 MP source size, promoted from the qualified 9×5 matrix above.
 *
 * The oracle is that matrix's, unchanged. Where edit coverage is zero (mask 255) the published pixels must
 * equal the independent frozen reference exactly; where edit coverage is full (mask 0) they must equal the
 * same composite with the protection layer removed and must differ from the reference, so the later global
 * change is proven to have reached everything outside the protected area.
 *
 * ADR 0076's 512 MiB proof ceiling (`CREATIVE_MAX_PROOF_BYTES_V1`) is a resource fact, not part of that
 * oracle, and it is unchanged. What changed is the accounting: the path is now charged its measured
 * `frozen-protection` term (9 carriers + 8 byte planes per pixel, from the CP10 carrier census) plus the
 * caller's 32 MiB margin — 489,554,432 B at 3 MP float, 47,316,480 B inside the same ceiling — instead of
 * the blanket 9·C + 13 term plus a second copy of the retained reference and its in-flight capture, which
 * billed 621,554,432 B for the same work. Both backends are therefore expected to qualify, and a refusal
 * on either is red, because it would mean the accounted retention changed and needs a recorded decision.
 * The fence keeps a red arm in the same cell: `overBudgetProbe` asks the same path for a genuinely
 * over-budget retention and must still be refused above the unchanged limit.
 */
async function qualifyFrozenProtectionAt3Mp(page: Page, fallback: boolean) {
  return page.evaluate(async fallback => {
    const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const store = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const native = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerCandidateAdapter.ts")') as typeof import('./creativePartnerCandidateAdapter');
    const compiler = await (0, eval)('import("/src/lib/automation/agent/creativePartner/ownedGraphCompiler.ts")') as typeof import('@/lib/automation/agent/creativePartner/ownedGraphCompiler');
    const canonical = await (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentCanonical.ts")') as typeof import('@/lib/automation/agent/creativePartner/assignmentCanonical');
    const maskDigest = await (0, eval)('import("/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts")') as typeof import('@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan');
    const budgets = await (0, eval)('import("/src/lib/automation/agent/creative/regions/regionalPreservationBudget.ts")') as typeof import('@/lib/automation/agent/creative/regions/regionalPreservationBudget');
    type Region = import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1;
    type Protection = import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentGraphV1['protection'];
    type Operation = import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentOperationV1;
    type Model = import('@/model/Document').Document;
    const width = 2000, height = 1500, count = width * height;
    const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };
    const timings: Record<string, number> = {};
    const unaccounted = { shape: 0, untracked: 0, format: 0 };
    const audit = { created: 0, deleted: 0, liveTextures: 0, liveBytes: 0, peakTextures: 0, peakBytes: 0 };
    const started = performance.now();
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; document.body.appendChild(canvas);
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    const extension = gl.getExtension.bind(gl);
    if (fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
    const allocations = new Map<WebGLTexture, number>();
    const create = gl.createTexture.bind(gl), remove = gl.deleteTexture.bind(gl), upload = gl.texImage2D.bind(gl);
    gl.createTexture = () => { const texture = create(); if (texture) {
      allocations.set(texture, 0); audit.created++; audit.liveTextures++; audit.peakTextures = Math.max(audit.peakTextures, audit.liveTextures);
    } return texture; };
    gl.deleteTexture = texture => { remove(texture); if (texture && allocations.has(texture)) {
      audit.liveBytes -= allocations.get(texture)!; allocations.delete(texture); audit.liveTextures--; audit.deleted++;
    } };
    // Counted, not thrown: an unaccounted upload must be reported as an accounting gap at the gate rather
    // than surface as an opaque adapter `proof-unavailable`.
    gl.texImage2D = (...args: unknown[]) => {
      Reflect.apply(upload, gl, args);
      if (args[0] !== gl.TEXTURE_2D || args.length < 9 || typeof args[3] !== 'number' || typeof args[4] !== 'number') { unaccounted.shape++; return; }
      const texture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
      if (!texture || !allocations.has(texture)) { unaccounted.untracked++; return; }
      const bpp = args[2] === gl.RGBA16F ? 8 : args[2] === gl.RGBA8 || args[2] === gl.RGBA ? 4 : args[2] === gl.R16F ? 2 : args[2] === gl.R8 ? 1 : 0;
      if (!bpp) { unaccounted.format++; return; }
      const bytes = args[3] * args[4] * bpp;
      audit.liveBytes += bytes - allocations.get(texture)!; allocations.set(texture, bytes);
      audit.peakBytes = Math.max(audit.peakBytes, audit.liveBytes);
    };
    const renderer = new engine.Compositor(canvas);
    assert(renderer.deepColorReadbackSupported() === !fallback, 'Actual requested native backend');
    const storage = fallback ? 'rgba8' as const : 'rgba16f-float32' as const;
    // The adapter's own freeze accounting, restated here so the gate can check the exact equation.
    const freezeBudget = budgets.creativePreservationAllocationBudgetV1(width, height, storage, 32 * 1024 * 1024, 'frozen-protection');
    // Same path, a retention that genuinely does not fit: the fence must still refuse above the ceiling.
    const overBudgetProbe = budgets.creativePreservationAllocationBudgetV1(width, height, storage,
      budgets.CREATIVE_MAX_PROOF_BYTES_V1, 'frozen-protection');
    const source = docs.createDocument({ id: 'cp02-protection-3mp', name: 'Protected native source', width, height,
      layers: [layers.createRasterLayer({ id: 'source', name: 'Immutable source', width, height })], activeLayerId: 'source' });
    const sourceModel = JSON.stringify(source);
    const pixels = Uint8Array.from({ length: count * 4 }, (_, index) => index % 4 === 3 ? 255 : 13 + (index * 29) % 229);
    renderer.uploadPixelsToLayer('source', width, height, pixels);
    const witness = renderer.captureLayerResourceWitness('source', width, height);
    if (!witness) throw new Error('Source residency witness unavailable');
    const sourceCurrent = () => assert(renderer.layerResourceWitnessMatches(witness), 'Original source resource was written or replaced');
    const snapshot = (model: Model, sourceId?: string) => {
      renderer.invalidate();
      const raw = renderer.captureCreativeNativeSnapshot(model, sourceId);
      if (!raw || raw.width !== width || raw.height !== height || raw.storage !== storage) throw new Error('Native full-size snapshot unavailable');
      return raw;
    };
    const digest = async (model: Model, sourceId?: string) => {
      const raw = snapshot(model, sourceId);
      const hashed = await crypto.subtle.digest('SHA-256', new Uint8Array(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength).slice());
      return Array.from(new Uint8Array(hashed), value => value.toString(16).padStart(2, '0')).join('');
    };
    const sourceDigest = await digest(source, 'source');
    store.useEditorStore.getState().setDocument(source);
    const bridge = { copyLayerChecked: (from: string, to: string) => renderer.copyLayerTexture(from, to),
      createMask: (layer: import('@/model/Layer').Layer, fill: number) => renderer.createMask(layer, fill),
      uploadMask: (id: string, w: number, h: number, data: Float32Array) => renderer.resources.uploadMaskData(id, w, h, data),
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
      adapter = await native.createCreativePartnerCandidateAdapterV1({ expectedDocument: source, nativeStrategy: 'masked-adjustment-v1',
        compiler: compiler.CREATIVE_ASSIGNMENT_COMPILER_V1, ownerToken: 'cp02-protection-3mp',
        presentation: { visualLabel: 'Protected native qualification', announceShown: 'Shown', announceCleared: 'Cleared' },
        readEnvironment: () => { const state = store.useEditorStore.getState(); return state.document
          ? { document: state.document, history: state.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 } : null; },
        liveFrame: () => liveFrame, markDirty: () => undefined, onRecovery: () => recoveries.push('recovery'),
        previewTransientDocument(request) {
          if (request.kind === 'show') { preview = request.previewDocument; token = `protect-lease-${++sequence}`;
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
      if (!adapter) throw new Error('3MP protected source admission refused');
      const owner = adapter;
      assert(owner.getSource().sourceTier === 'S0' && owner.getSource().sourceDigest === sourceDigest, 'Exact admitted S0 source');
      let revision = 0;
      let parentBranchId: string | null = null;
      const request = async (temperaturePermille: number, regions: readonly Region[], protection: Protection = null) => {
        const n = ++revision;
        const operations: Operation[] = [
          { instanceId: 'global-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 },
          { instanceId: 'global-temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille, tintPermille: 0 },
        ];
        for (const region of regions) operations.push({ instanceId: `local-temperature-${region.regionId}`,
          scope: { kind: 'region', regionId: region.regionId }, kind: 'temperature', temperaturePermille: -120, tintPermille: 0 });
        const graph: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentGraphV1 = {
          version: 'creative-assignment-graph-v1', sourceDigest, operations, regions, protection };
        const attempt: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentAttemptV1 = {
          sessionId: 'cp02-protection-session', assignmentId: 'cp02-protection-assignment', intentRevision: n, workEpoch: n,
          attemptId: `protection-attempt-${n}`, source: owner.getSource(), parentBranchId, origin: 'local' };
        const draft = await canonical.createCreativeAssignmentDraftV1({ assignmentId: attempt.assignmentId, branchId: `protection-branch-${n}`, parentBranchId, intentRevision: n, graph });
        if (!draft) throw new Error(`Canonical graph ${n} refused`);
        const start = performance.now();
        const result = await owner.native.prepare(attempt, draft, new AbortController().signal);
        timings[`prepare${n}Ms`] = performance.now() - start;
        if (result.code !== 'draft-ready') throw new Error(`3MP protected preparation ${n}: ${result.reason}`);
        parentBranchId = result.draft.branchId;
        return { attempt, result };
      };
      const publish = async (prepared: Awaited<ReturnType<typeof request>>) => {
        const review = owner.preparePublicationReview(prepared.attempt, prepared.result.draft.branchId);
        if ('code' in review) throw new Error(`Publication review: ${review.reason}`);
        const start = performance.now();
        const kept = await owner.keep(review);
        timings[`keep${revision}Ms`] = performance.now() - start;
        if (kept.code !== 'committed') throw new Error(`Keep: ${kept.code}`);
        sourceCurrent();
        return digest(store.useEditorStore.getState().document!);
      };
      // Coverage 255 at index%7 === 1 or 6, coverage 0 at index%7 === 0 or 4: exact endpoints on both sides,
      // with fractional coverage in between. This is the 9x5 mask pattern at the 3 MP source size.
      const alpha8 = Uint8Array.from({ length: count }, (_, index) => [0, 255, 32, 170, 0, 85, 255][index % 7]!);
      const coverageAt = (index: number) => [0, 255, 32, 170, 0, 85, 255][index % 7]!;
      const global = await request(180, []);
      const adopted = await owner.adoptRegion({ frame: global.result.frame, alpha8,
        region: { regionId: 'protected-area', acceptanceId: 'protected-area-accepted', source: owner.getSource(),
          referenceBranchId: global.result.frame.branchId, referenceFrameId: global.result.frame.frameId, width, height,
          mapping: 'identity-v1', maskGeneration: 1, maskDigest: maskDigest.reviewedSelectionAlpha8DigestV1(width, height, alpha8)!,
          provenance: 'drawn', polarity: 'edit-inside' } }, new AbortController().signal);
      if (adopted.code !== 'accepted') throw new Error(`3MP adoption: ${adopted.reason}`);
      alpha8.fill(0); // Accepted preview, protection and History must retain independent canonical bytes.
      const region = adopted.region;
      const treatedDigest = await publish(await request(180, [region]));
      // The independent frozen reference: the committed appearance the protection must restore exactly.
      const reference = snapshot(store.useEditorStore.getState().document!);
      const freezeStarted = performance.now();
      const frozen = await owner.freezeProtection({ region, committedBranchId: parentBranchId! }, new AbortController().signal);
      timings.freezeMs = performance.now() - freezeStarted;
      if (frozen.code !== 'frozen') {
        assert(await digest(source, 'source') === sourceDigest && JSON.stringify(source) === sourceModel, 'Refused freeze altered the original source');
        return { kind: 'protection-capacity-refused' as const, stage: 'freeze', reason: frozen.reason, storage, freezeBudget, overBudgetProbe,
          history: store.useEditorStore.getState().history.undoStack.length, treatedDigest,
          sourceUnchanged: true, audit, unaccounted, timings, recoveries };
      }
      const independentReference = frozen.protection.referenceFrameId !== region.referenceFrameId;
      let protectedDraft: Awaited<ReturnType<typeof request>>;
      try { protectedDraft = await request(-200, [region], frozen.protection); }
      catch (error) {
        assert(await digest(source, 'source') === sourceDigest && JSON.stringify(source) === sourceModel, 'Refused protected preparation altered the original source');
        return { kind: 'protection-capacity-refused' as const, stage: 'proof', reason: error instanceof Error ? error.message : String(error),
          storage, freezeBudget, overBudgetProbe, history: store.useEditorStore.getState().history.undoStack.length, treatedDigest,
          sourceUnchanged: true, audit, unaccounted, timings, recoveries };
      }
      const evidence = protectedDraft.result.evidence.map(value => value.channel === 'mechanical' ? value.kind : value.channel);
      const protectedDigest = await publish(protectedDraft);
      const protectedDocument = store.useEditorStore.getState().document!;
      const protectedLayerId = protectedDocument.layers[protectedDocument.layers.length - 1]!.id;
      const protectedNative = snapshot(protectedDocument);
      // The same published composite without its protection layer: what every pixel would have become.
      const currentOutside = snapshot({ ...protectedDocument, layers: protectedDocument.layers.slice(0, -1) });
      // Same oracle as the qualified 9x5 protection cells: exact equality with the independent frozen
      // reference where edit coverage is zero, exact equality with the unprotected composite where it is
      // full, and at least one full-coverage channel actually moved away from the reference. The changed
      // and checked channel counts are reported rather than turned into an invented threshold, because
      // quantization legitimately leaves some channels on the same value after a temperature change.
      let endpointExact = true, protectedSamples = 0, outsideSamples = 0;
      let outsideChangedChannels = 0, outsideCheckedChannels = 0;
      const compareStarted = performance.now();
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const coverage = coverageAt((height - 1 - y) * width + x);
        if (coverage !== 0 && coverage !== 255) continue;
        if (coverage === 255) protectedSamples++; else outsideSamples++;
        for (let channel = 0; channel < 3; channel++) {
          const index = (y * width + x) * 4 + channel;
          if (coverage === 255 && protectedNative.data[index] !== reference.data[index]) endpointExact = false;
          if (coverage === 0 && protectedNative.data[index] !== currentOutside.data[index]) endpointExact = false;
          if (coverage === 0) { outsideCheckedChannels++; if (protectedNative.data[index] !== reference.data[index]) outsideChangedChannels++; }
        }
      }
      timings.compareMs = performance.now() - compareStarted;
      if (!owner.releaseProtection(frozen.protection)) throw new Error('Protection release unavailable');
      const releasedDigest = await publish(await request(20, [region]));
      const removed = renderer.layerResourceAbsent(protectedLayerId);
      const history = store.useEditorStore.getState().history.undoStack.length;
      assert(await digest(source, 'source') === sourceDigest, 'Source native bytes changed during protected editing');
      owner.dispose();
      const snapshots = [treatedDigest, protectedDigest, releasedDigest];
      const undo: string[] = [], redo: string[] = [];
      const historyStarted = performance.now();
      for (let index = 0; index < 3; index++) { store.useEditorStore.getState().undo(); undo.push(await digest(store.useEditorStore.getState().document!)); sourceCurrent(); }
      for (let index = 0; index < 3; index++) { store.useEditorStore.getState().redo(); redo.push(await digest(store.useEditorStore.getState().document!)); sourceCurrent(); }
      timings.historyMs = performance.now() - historyStarted;
      assert(await digest(source, 'source') === sourceDigest && JSON.stringify(source) === sourceModel, 'Original source identity after full history traversal');
      timings.fixtureMs = performance.now() - started;
      return { kind: 'protection-3mp-qualified' as const, storage, freezeBudget, overBudgetProbe, endpointExact, outsideChangedChannels, outsideCheckedChannels, protectedSamples, outsideSamples,
        independentReference, evidence, removed, history, snapshots, undo, redo, sourceDigest, distinct: new Set(snapshots).size,
        audit, unaccounted, timings, recoveries };
    } finally { adapter?.dispose(); store.useEditorStore.getState().setDocument(null); renderer.dispose(); canvas.remove(); }
  }, fallback);
}

describe('Creative Partner frozen protection at the 3 MP source size', () => {
  it.each([false, true])('freezes, preserves exactly against the independent reference and reverses, or refuses its accounted ceiling (RGBA8=%s)', async fallback => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const result = await qualifyFrozenProtectionAt3Mp(page, fallback);
      console.info('CP02_3MP_PROTECTION_RECEIPT', JSON.stringify(result));
      expect(result.unaccounted).toEqual({ shape: 0, untracked: 0, format: 0 });
      expect(result.recoveries).toEqual([]);
      expect(result.audit.created).toBeGreaterThan(0);
      expect(result.audit.deleted).toBe(result.audit.created);
      expect(result.audit.liveTextures).toBe(0); expect(result.audit.liveBytes).toBe(0);
      // The unchanged ceiling still refuses a retention that genuinely does not fit this same path.
      expect(result.overBudgetProbe.allowed).toBe(false);
      expect(result.overBudgetProbe.requiredBytes).toBeGreaterThan(result.overBudgetProbe.limitBytes);
      expect(result.overBudgetProbe.limitBytes).toBe(512 * 1024 * 1024);
      // Both backends now fit the measured `frozen-protection` term. A refusal reports its stage and
      // the exact equation rather than passing as an alternative branch.
      expect(result.kind).toBe('protection-3mp-qualified');
      if (result.kind !== 'protection-3mp-qualified') {
        expect(result.freezeBudget).toEqual({ allowed: true, requiredBytes: 0, limitBytes: 512 * 1024 * 1024 });
        return;
      }
      // 3,000,000 x (9 native carriers + 8 byte planes) + the caller's 32 MiB margin, from the census.
      expect(result.freezeBudget).toEqual({ allowed: true, requiredBytes: 3_000_000 * (9 * (fallback ? 4 : 16) + 8) + 32 * 1024 * 1024,
        limitBytes: 512 * 1024 * 1024 });
      expect(result.endpointExact).toBe(true); expect(result.outsideChangedChannels).toBeGreaterThan(0);
      expect(result.protectedSamples).toBeGreaterThan(0); expect(result.outsideSamples).toBeGreaterThan(0);
      expect(result.outsideCheckedChannels).toBe(result.outsideSamples * 3);
      expect(result.independentReference).toBe(true);
      expect(result.evidence).toEqual(['whole-photo-exact', 'preserve-complement', 'protected-reference']);
      expect(result.removed).toBe(true);
      expect(result.history).toBe(3); expect(result.distinct).toBe(3);
      expect(result.undo).toEqual([result.snapshots[1], result.snapshots[0], result.sourceDigest]);
      expect(result.redo).toEqual(result.snapshots);
    } finally { await browser.close(); await server.close(); }
  }, 300_000);
});

/**
 * Per-path CPU proof-carrier census behind `CP_PROOF_CENSUS=1`.
 *
 * `creativePreservationAllocationBudgetV1` charges every caller the same blanket
 * `w·h·(9·carrierBytes + 13)`, which was derived for the four-frames-in/four-clones-retained region
 * registry and is simply inherited by paths that hold one or two frames. These cells walk each
 * production path with the real adapter, Compositor and compiler and record what it actually
 * allocates, so the per-path terms in `regionalPreservationBudget.ts` are pinned to receipts.
 *
 * They are gated because they are pure measurement, not a guard: the guards they feed are the
 * receipt-pinned unit assertions in `regionalPreservationBudget.test.ts` and the qualification cells
 * above, which run unconditionally. Liveness needs an exposed collector, so these launch Chromium
 * with `--js-flags=--expose-gc`; without it the census reports allocation upper bounds and says so.
 */
describe.runIf(process.env.CP_PROOF_CENSUS === '1')('Creative Partner proof-path allocation census', () => {
  const paths = ['region-registry-proof', 'whole-photo-stream', 'region-carrier-proof', 'masked-stage-proof',
    'frozen-protection', 'manual-capture', 'provider-capture', 'comparison-capture'] as const;
  const cells = paths.flatMap(path => [false, true].flatMap(fallback =>
    // The float protection path is over the accounted ceiling at 3 MP today, so its carrier shape is
    // measured at a size the unchanged budget admits and confirmed at 3 MP once the term is measured.
    (!fallback && (path === 'frozen-protection' || path === 'masked-stage-proof') ? [[2000, 1500], [1400, 1050]] : [[2000, 1500]])
      .map(([width, height]) => ({ path, fallback, width: width!, height: height! }))));

  /**
   * The S1 refusal matrix: at 12 MP the streamed whole-photo path is admitted and every path that
   * retains a full-resolution frame refuses `capacity`, on the real adapter rather than by reading the
   * budget function back to itself. `region-registry-proof` is deliberately absent — that cell holds
   * four native frames and four clones directly, without the adapter, so running it at 12 MP would
   * allocate the 768 MB the budget exists to refuse; its refusal is pinned in
   * `regionalPreservationBudget.test.ts` instead.
   */
  const tier = CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1['whole-photo-seven-v1'].streamedTierQualification;
  const tierWidth = tier?.maximumDimension ?? 2000;
  const tierHeight = tier ? tier.qualifiedPixels / tier.maximumDimension : 1500;
  const tierCells = (['whole-photo-stream', 'region-carrier-proof', 'masked-stage-proof', 'frozen-protection',
    'manual-capture', 'provider-capture', 'comparison-capture'] as const)
    .flatMap(path => [false, true].map(fallback => ({ path, fallback, width: tierWidth, height: tierHeight })));
  it.each(cells)('records $path allocations at $width x$height (RGBA8=$fallback)', async ({ path, fallback, width, height }) => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await chromium.launch({ headless: true,
      args: ['--enable-webgl', '--ignore-gpu-blocklist', '--js-flags=--expose-gc', '--enable-precise-memory-info'] });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      // The harness lives outside `src/`, so its shape is declared here rather than imported: a
      // parent-relative specifier into the experiment tree is what `lint:imports` exists to prevent.
      type Receipt = Readonly<{ path: string; storage: string; code: string; detail: Record<string, unknown>;
        sourceUnchanged: boolean; recoveries: readonly string[];
        census: Readonly<{ collectable: boolean; peakLiveBytes: number; peakLiveCarriers: number;
          peakLiveCarrierEquivalents: number; peakLiveBytesPerPixel: number }>;
        gpu: Readonly<{ peakBytes: number }> }>;
      const receipt = await page.evaluate(async scenario => {
        const harness = await (0, eval)('import("/experiments/cp10/nativeProductQualification.ts")') as {
          measureCreativeProofPathV1(input: typeof scenario): Promise<unknown>;
        };
        return await harness.measureCreativeProofPathV1(scenario);
      }, { width, height, fallback, path }) as Receipt;
      const { mkdir, writeFile } = await import('node:fs/promises');
      const directory = '/private/tmp/cp-claude-evidence/proof-accounting/receipts';
      await mkdir(directory, { recursive: true });
      await writeFile(`${directory}/${path}-${width}x${height}-${fallback ? 'rgba8' : 'rgba16f'}.json`,
        `${JSON.stringify({ observedAt: new Date().toISOString(), receipt }, null, 2)}\n`);
      console.info('CP_PROOF_CENSUS_RECEIPT', JSON.stringify({ path, width, height, storage: receipt.storage, code: receipt.code,
        detail: receipt.detail, peakLiveBytes: receipt.census.peakLiveBytes, peakLiveCarriers: receipt.census.peakLiveCarriers,
        carrierEquivalents: receipt.census.peakLiveCarrierEquivalents, bytesPerPixel: receipt.census.peakLiveBytesPerPixel,
        collectable: receipt.census.collectable, gpuPeak: receipt.gpu.peakBytes }));
      expect(receipt.code).not.toBe('error');
      expect(receipt.sourceUnchanged).toBe(true);
      expect(receipt.recoveries).toEqual([]);
      expect(receipt.census.collectable).toBe(true);
    } finally { await browser.close(); await server.close(); }
  }, 600_000);

  it.each(tierCells)('records the S1 $path outcome at $width x$height (RGBA8=$fallback)', async ({ path, fallback, width, height }) => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await chromium.launch({ headless: true,
      args: ['--enable-webgl', '--ignore-gpu-blocklist', '--js-flags=--expose-gc', '--enable-precise-memory-info'] });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      type Receipt = Readonly<{ path: string; storage: string; code: string; detail: Record<string, unknown>;
        sourceUnchanged: boolean; recoveries: readonly string[];
        census: Readonly<{ collectable: boolean; peakLiveBytes: number; peakLiveCarriers: number;
          peakLiveCarrierEquivalents: number; peakLiveBytesPerPixel: number }>;
        gpu: Readonly<{ peakBytes: number }> }>;
      const receipt = await page.evaluate(async scenario => {
        const harness = await (0, eval)('import("/experiments/cp10/nativeProductQualification.ts")') as {
          measureCreativeProofPathV1(input: typeof scenario): Promise<unknown>;
        };
        return await harness.measureCreativeProofPathV1(scenario);
      }, { width, height, fallback, path }) as Receipt;
      const { mkdir, writeFile } = await import('node:fs/promises');
      const directory = '/private/tmp/cp-claude-evidence/source-tiers/receipts';
      await mkdir(directory, { recursive: true });
      await writeFile(`${directory}/${path}-${width}x${height}-${fallback ? 'rgba8' : 'rgba16f'}.json`,
        `${JSON.stringify({ observedAt: new Date().toISOString(), receipt }, null, 2)}\n`);
      console.info('CP_SOURCE_TIER_RECEIPT', JSON.stringify({ path, width, height, storage: receipt.storage,
        code: receipt.code, detail: receipt.detail, peakLiveBytes: receipt.census.peakLiveBytes,
        peakLiveCarriers: receipt.census.peakLiveCarriers, bytesPerPixel: receipt.census.peakLiveBytesPerPixel,
        collectable: receipt.census.collectable, gpuPeak: receipt.gpu.peakBytes }));
      expect(receipt.code).not.toBe('error');
      expect(receipt.sourceUnchanged).toBe(true);
      expect(receipt.recoveries).toEqual([]);
      // Read the expectation off the registry rather than restating it, so this cell tracks whatever
      // the tier currently claims. While a host gate outside the streamed path still refuses the tier
      // nothing at 12 MP is admitted at all; once it lifts, the streamed path is the only one that is,
      // and every retaining path refuses `capacity`. Either way nothing above 3 MP retains a carrier.
      const admitted = CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1['whole-photo-seven-v1'].streamedTierQualification?.hostAdmitted ?? false;
      expect(receipt.census.peakLiveCarriers).toBeLessThanOrEqual(1);
      if (!admitted) expect(receipt.code).toBe('refused');
      else if (path === 'whole-photo-stream') expect(receipt.code).toBe('measured');
      else { expect(receipt.code).toBe('refused'); expect(receipt.detail.reason).toBe('capacity'); }
    } finally { await browser.close(); await server.close(); }
  }, 900_000);
});
