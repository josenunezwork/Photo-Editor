import { chromium } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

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
