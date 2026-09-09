import { launchModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

/** W0 experiment only: native graph feasibility, not a CP publication grant or UI. */
describe('CP00 ordered global and regional graph with native history', () => {
  it.each([false, true])('replaces global slots through two Keeps and Undo/Redo (RGBA8=%s)', async (forceRgba8) => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const result = await page.evaluate(async (fallback) => {
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const store = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
        const exact = await (0, eval)('import("/src/lib/automation/agent/execution/agentExactStoreCommand.ts")') as typeof import('@/lib/automation/agent/execution/agentExactStoreCommand');
        const resources = await (0, eval)('import("/src/lib/automation/agent/creative/creativeCorrectionResources.ts")') as typeof import('./creativeCorrectionResources');
        const digest = await (0, eval)('import("/src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts")') as typeof import('@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan');
        const width = 9; const height = 5;
        const source = docs.createDocument({ id: 'cp00-photo', name: 'CP00 source', width, height,
          layers: [layers.createRasterLayer({ id: 'base', name: 'Source', width, height })], activeLayerId: 'base' });
        const sourceJson = JSON.stringify(source);
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: false, depth: false, stencil: false });
        if (!gl) throw new Error('WebGL2 unavailable');
        const getExtension = gl.getExtension.bind(gl);
        if (fallback) gl.getExtension = (name: string) => name === 'EXT_color_buffer_float' ? null : getExtension(name);
        const compositor = new engine.Compositor(canvas);
        const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : 23 + (i * 29) % 195);
        const q = Uint8Array.from({ length: width * height }, (_, i) => [0, 255, 32, 170, 0, 85, 255][i % 7]!);
        const region: import('./creativeSessionTypes').CreativeAcceptedRegionSnapshotV1 = { approvedAlpha8: q, resourceGeneration: 1,
          binding: { acceptanceId: 'cp00-region', referenceCandidateId: 'cp00-global', width, height,
            maskDigest: digest.reviewedSelectionAlpha8DigestV1(width, height, q)!, sourceGridMapping: 'identity-v1',
            source: { documentId: source.id, revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'cp00-source' } } };
        // Test-local graph compiler sketch. Original source is always the input;
        // anchor supplies revision only. Regional temperature is a separate op.
        const compile = (temperature: number, local: boolean, anchor: import('@/model/Document').Document) => {
          const doc = structuredClone(source); doc.revision = anchor.revision;
          const globalEffects: import('@/model/AdjustmentNode').AdjustmentNode[] = [
            { id: 'global-exposure', type: 'exposure', enabled: true, opacity: 1, params: { exposure: .25, blackLevel: 0 } },
            { id: 'global-temperature', type: 'color-temperature', enabled: true, opacity: 1, params: { temperature, tint: 0 } },
          ];
          doc.layers[0]!.effects = globalEffects;
          if (local) {
            const top = structuredClone(doc.layers[0]!); top.id = 'regional'; top.hasMask = true; top.maskEnabled = true; top.maskLinked = true;
            top.effects = globalEffects.map(effect => ({ ...effect, id: `regional-inherited-${effect.id}`, params: { ...effect.params } }));
            top.effects.push({ id: 'regional-correction', type: 'color-temperature', enabled: true, opacity: 1, params: { temperature: -.12, tint: 0 } });
            doc.layers.push(top);
          }
          return doc;
        };
        const read = (doc: import('@/model/Document').Document) => { compositor.invalidate(); return [...compositor.readCompositePixelsSrgb(doc).data]; };
        const live = () => store.useEditorStore.getState().document!;
        const recoveries: string[] = [];
        let owner: import('./creativeCorrectionResources').CreativeCorrectionResourceOwnerV1 | null = null;
        try {
          compositor.uploadPixelsToLayer('base', width, height, pixels);
          const sourceWitness = compositor.captureDocumentResourceWitness(source);
          if (!sourceWitness) throw new Error('Source resource witness unavailable');
          store.useEditorStore.getState().setDocument(source);
          const global = compile(.18, false, source);
          const firstDraft = compile(.18, true, source);
          const bridge: ReturnType<import('./creativeCorrectionResources').CreativeCorrectionResourcePortsV1['getBridge']> = {
            copyLayerChecked: (from, to) => compositor.copyLayerTexture(from, to),
            createMask: (layer, fill) => compositor.createMask(layer, fill),
            uploadMask: (id, w, h, data) => { compositor.resources.uploadMaskData(id, w, h, data); },
            readMaskPixels: layer => compositor.readMaskPixelsSrgb(layer),
            disposeLayer: id => compositor.disposeLayerResource(id),
          };
          owner = resources.createCreativeCorrectionResourceOwnerV1({ sourceLayerId: 'base', correctionLayer: firstDraft.layers[1]!, region }, {
            getBridge: () => bridge,
            sourceResourcesAreCurrent: () => compositor.documentResourceWitnessMatches(sourceWitness),
            resourceAbsent: id => compositor.layerResourceAbsent(id),
            captureCorrectionWitness: (id, w, h) => compositor.captureLayerResourceWitness(id, w, h),
            correctionWitnessIsCurrent: witness => compositor.layerResourceWitnessMatches(witness as import('@/engine/Compositor').LayerResourceResidencyWitnessV1),
            onRecovery: failure => recoveries.push(failure.reason),
          });
          if (!owner?.prepare()) throw new Error('Detached resource allocation refused');
          const sourceFrame = read(source); const globalFrame = read(global); const firstFrame = read(firstDraft);
          const historyBeforeKeep = store.useEditorStore.getState().history.undoStack.length;
          const first = await exact.executeExactAgentDocumentCommand({ expectedDocument: source, label: 'CP00 Keep 1',
            build: () => ({ ok: true, after: firstDraft, receipt: { ordinal: 1 } }),
            resourceRedo: owner.redo, resourceUndo: owner.undo, resourceMemoryBytes: owner.retainedMemoryBytes,
            resourceDisposeRetainedData: owner.disposeRetainedData });
          if (first.code !== 'committed') throw new Error(`First native command: ${first.code}`);
          const firstAnchor = live(); const firstPublishedFrame = read(firstAnchor);
          const secondDraft = compile(.04, true, firstAnchor);
          const secondFrame = read(secondDraft);
          // Independent native oracle assembled with distinct IDs, literal effect
          // values and the same unchanged pixel input, not the compiler above.
          const oracle = structuredClone(source);
          oracle.layers[0]!.effects = [
            { id: 'oracle-e', type: 'exposure', enabled: true, opacity: 1, params: { exposure: .25, blackLevel: 0 } },
            { id: 'oracle-t', type: 'color-temperature', enabled: true, opacity: 1, params: { temperature: .04, tint: 0 } },
          ];
          const oracleRegion = structuredClone(oracle.layers[0]!); oracleRegion.id = 'oracle-region'; oracleRegion.hasMask = true; oracleRegion.maskEnabled = true; oracleRegion.maskLinked = true;
          oracleRegion.effects = [
            { id: 'oracle-re', type: 'exposure', enabled: true, opacity: 1, params: { exposure: .25, blackLevel: 0 } },
            { id: 'oracle-rt', type: 'color-temperature', enabled: true, opacity: 1, params: { temperature: .04, tint: 0 } },
            { id: 'oracle-local', type: 'color-temperature', enabled: true, opacity: 1, params: { temperature: -.12, tint: 0 } },
          ];
          oracle.layers.push(oracleRegion);
          compositor.uploadPixelsToLayer('oracle-region', width, height, pixels);
          // Native upload has lower-left rows; q is canonical upper-left data.
          const oracleMask = Float32Array.from({ length: width * height }, (_, i) => q[(height - 1 - Math.floor(i / width)) * width + i % width]! / 255);
          compositor.resources.uploadMaskData('oracle-region', width, height, oracleMask);
          const oracleFrame = read(oracle);
          const second = await exact.executeExactAgentDocumentCommand({ expectedDocument: firstAnchor, label: 'CP00 Keep 2',
            build: () => ({ ok: true, after: secondDraft, receipt: { ordinal: 2 } }) });
          if (second.code !== 'committed') throw new Error(`Second native command: ${second.code}`);
          const historyAfterKeeps = store.useEditorStore.getState().history.undoStack.length;
          const publishedSecond = read(live());
          store.useEditorStore.getState().undo(); const undoSecond = read(live());
          store.useEditorStore.getState().undo(); const undoFirst = read(live()); const regionAbsentAfterUndo = compositor.layerResourceAbsent('regional');
          store.useEditorStore.getState().redo(); const redoFirst = read(live());
          store.useEditorStore.getState().redo(); const redoSecond = read(live());
          const cancelled = new AbortController(); cancelled.abort();
          const abortResult = await exact.executeExactAgentDocumentCommand({ expectedDocument: live(), label: 'CP00 cancelled', signal: cancelled.signal,
            build: current => ({ ok: true, after: compile(.02, true, current), receipt: {} }) });
          const stale = await exact.executeExactAgentDocumentCommand({ expectedDocument: firstAnchor, label: 'CP00 stale',
            build: () => ({ ok: true, after: secondDraft, receipt: {} }) });
          return { sourceFrame, globalFrame, firstFrame, firstPublishedFrame, secondFrame, oracleFrame, publishedSecond,
            undoSecond, undoFirst, redoFirst, redoSecond, historyBeforeKeep, historyAfterKeeps,
            finalHistory: store.useEditorStore.getState().history.undoStack.length,
            sourceUnchanged: JSON.stringify(source) === sourceJson,
            sourceResourcesCurrent: compositor.documentResourceWitnessMatches(sourceWitness),
            regionAbsentAfterUndo, regionCurrentAfterRedo: owner.verifyInstalled(), retainedBytes: owner.retainedMemoryBytes,
            counts: live().layers.map(layer => layer.effects.length), abortCode: abortResult.code, staleCode: stale.code,
            float: compositor.deepColorReadbackSupported(), renderer: gl.getParameter(gl.RENDERER) as string, mask: [...q], recoveries };
        } finally {
          store.useEditorStore.getState().setDocument(null); owner?.disposeRetainedData(); compositor.dispose();
        }
      }, forceRgba8);
      expect(result.float).toBe(!forceRgba8);
      expect(result.historyBeforeKeep).toBe(0); expect(result.historyAfterKeeps).toBe(2); expect(result.finalHistory).toBe(2);
      expect(result.sourceUnchanged).toBe(true); expect(result.sourceResourcesCurrent).toBe(true);
      expect(result.regionAbsentAfterUndo).toBe(true); expect(result.regionCurrentAfterRedo).toBe(true);
      expect(result.retainedBytes).toBe(45); expect(result.counts).toEqual([2, 3]);
      expect(result.abortCode).toBe('cancelled'); expect(result.staleCode).toBe('document-changed');
      expect(result.firstPublishedFrame).toEqual(result.firstFrame); expect(result.secondFrame).toEqual(result.oracleFrame);
      expect(result.publishedSecond).toEqual(result.secondFrame); expect(result.undoSecond).toEqual(result.firstFrame);
      expect(result.undoFirst).toEqual(result.sourceFrame); expect(result.redoFirst).toEqual(result.firstFrame); expect(result.redoSecond).toEqual(result.secondFrame);
      expect(result.firstFrame).not.toEqual(result.globalFrame); expect(result.secondFrame).not.toEqual(result.firstFrame);
      for (let i = 0; i < result.mask.length; i++) if (result.mask[i] === 0) {
        expect(result.firstFrame.slice(i * 4, i * 4 + 4)).toEqual(result.globalFrame.slice(i * 4, i * 4 + 4));
      }
      expect(result.recoveries).toEqual([]);
    } finally { await browser.close(); await server.close(); }
  }, 60_000);
});
