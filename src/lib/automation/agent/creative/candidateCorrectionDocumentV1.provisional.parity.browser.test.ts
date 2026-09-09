import { launchModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('creative provisional instrument WebGL continuity', () => {
  it('renders three warmth refinements without changing pristine, owned-base, plain-pair or instrument-pair heads', async () => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const results = await page.evaluate(async () => {
        const directions = await (0, eval)('import("/src/lib/automation/agent/creative/candidateDerivationDirectionsV1.ts")') as typeof import('./candidateDerivationDirectionsV1');
        const corrections = await (0, eval)('import("/src/lib/automation/agent/creative/candidateCorrectionDocumentV1.ts")') as typeof import('./candidateCorrectionDocumentV1');
        const instruments = await (0, eval)('import("/src/lib/automation/agent/creative/instrumentDerivationV1.ts")') as typeof import('./instrumentDerivationV1');
        const documents = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const state = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const width = 32; const height = 8;
        const source = documents.createDocument({ id: 'doc', name: 'Photo', width, height,
          layers: [layers.createRasterLayer({ id: 'base', name: 'Photo', width, height })], activeLayerId: 'base' });
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const compositor = new engine.Compositor(canvas);
        try {
          const bytes = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : 40 + index % 170);
          for (const id of ['base', 'top']) compositor.uploadPixelsToLayer(id, width, height, bytes);
          const mask = Float32Array.from({ length: width * height }, (_, index) => [0, 0, 85 / 255, 170 / 255, 1, 1, 0, 0][index % 8]!);
          compositor.resources.uploadMaskData('top', width, height, mask);
          const read = (doc: import('@/model/Document').Document) => { compositor.invalidate(); return [...compositor.readCompositePixelsSrgb(doc).data]; };
          const treatments: import('./creativeSessionTypes').CreativeWholePhotoTreatmentV1[] = [
            { templateId: 'warm-color' }, { templateId: 'exposure-temperature-v1', exposureMilliEv: 250, temperaturePermille: -100 },
            { templateId: 'warm-color' }, { templateId: 'exposure-temperature-v1', exposureMilliEv: 250, temperaturePermille: -100 }];
          return treatments.map((treatment, mode) => {
            const referenceIds = treatment.templateId === 'exposure-temperature-v1' ? ['primary', 'reference-temperature'] : ['primary'];
            const inherited = treatment.templateId === 'exposure-temperature-v1' ? ['inherited-exposure'] : [];
            const reference = directions.buildCreativeTypedCandidateDocumentV1({ sourceDocument: source, sourceLayerId: 'base', treatment, ownedEffectIds: referenceIds });
            if (!reference.ok) throw new Error(reference.code);
            let current = structuredClone(mode === 0 ? source : reference.document); current.revision += mode;
            const stamp = { documentId: 'doc', revision: current.revision, generation: 1, resourceGeneration: 1, snapshotId: 'current' };
            const pair = { baseLayerId: 'base', baseEffectId: 'primary', correctionLayerId: 'top', correctionEffectId: 'regional-temperature' };
            let parent: import('./creativeSessionTypes').CreativeProvisionalInstrumentV1 = {
              parentCandidate: { sessionId: 'session', candidateId: 'light-preview', parentCandidateId: 'reference', referenceCandidateId: 'reference',
                source: stamp, intentRevision: 2, sequence: 2 }, parentRecipeDigest: 'a'.repeat(64), temperaturePermille: 80,
              intent: { kind: 'light-balance', target: 'both-regions', balanceMillistops: 500, liftMillistops: 100,
                semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'reference', referenceCandidateId: 'reference' },
              ownership: pair, insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside', inheritedEffectIds: inherited,
            };
            let base: import('./creativeSessionTypes').CreativeCorrectionDocumentInputV1 = {
              currentDocument: current, referenceDocument: reference.document, referenceTreatment: treatment,
              referenceOwnedEffectIds: referenceIds, correctionInheritedEffectIds: inherited, ownership: pair,
              intent: { kind: 'correction', target: 'region', preservation: 'keep-complement', tint: 0, temperaturePermille: 80,
                semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'light-preview', referenceCandidateId: 'reference' },
              region: { acceptanceId: 'region', referenceCandidateId: 'reference', width, height, maskDigest: 'a'.repeat(64), sourceGridMapping: 'identity-v1',
                source: { ...stamp, revision: reference.document.revision, snapshotId: 'reference-source' } },
            };
            if (mode >= 2) {
              const plain = corrections.buildCreativeCorrectionDocumentV1(base);
              if (!plain.ok) throw new Error(plain.code);
              const old = mode === 2 ? plain : instruments.buildCreativeInstrumentDocumentV1({ ...base, currentDocument: plain.document,
                intent: { ...parent.intent, balanceMillistops: 200, liftMillistops: 100 }, temperaturePermille: 80,
                insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside' });
              if (!old.ok) throw new Error(old.code);
              current = old.document; current.revision += 1;
              base = { ...base, currentDocument: current };
              parent = { ...parent, parentCandidate: { ...parent.parentCandidate,
                source: { ...parent.parentCandidate.source, revision: current.revision } } };
            }
            const actualBefore = read(current);
            state.useEditorStore.setState({ document: current });
            const initialStore = state.useEditorStore.getState();
            const initialUndoCount = initialStore.history.undoStack.length;
            const initialRedoCount = initialStore.history.redoStack.length;
            const original = JSON.stringify(base);
            const first = instruments.buildCreativeInstrumentDocumentV1({ ...base, intent: parent.intent, temperaturePermille: 80,
              insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside' });
            if (!first.ok) throw new Error(first.code);
            const firstFrame = read(first.document);
            const frames = [70, 60, 50].map((temperaturePermille, index) => {
              const provisional = corrections.buildCreativeCorrectionDocumentV1({ ...base, provisionalInstrument: parent,
                intent: { ...base.intent, parentCandidateId: parent.parentCandidate.candidateId, temperaturePermille } });
              const fresh = instruments.buildCreativeInstrumentDocumentV1({ ...base, intent: parent.intent, temperaturePermille,
                insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside' });
              if (!provisional.ok || !fresh.ok) throw new Error('refinement refused');
              const frame = { actual: read(provisional.document), fresh: read(fresh.document), revision: provisional.document.revision,
                counts: provisional.document.layers.map(layer => layer.effects.length) };
              parent = { ...parent, temperaturePermille, parentRecipeDigest: `${index + 1}`.repeat(64), parentCandidate: {
                ...parent.parentCandidate, candidateId: `warm-${index}`, parentCandidateId: parent.parentCandidate.candidateId,
                sequence: parent.parentCandidate.sequence + 1, intentRevision: parent.parentCandidate.intentRevision + 1 } };
              return frame;
            });
            return { firstFrame, frames, actualBefore, actualAfter: read(current), expectedActualLayerCount: mode >= 2 ? 2 : 1, currentRevision: current.revision, unchangedHead: JSON.stringify(base) === original,
              noHistory: state.useEditorStore.getState().history === initialStore.history
                && initialStore.history.undoStack.length === initialUndoCount && initialStore.history.redoStack.length === initialRedoCount,
              actualHeadIdentityUnchanged: state.useEditorStore.getState().document === current,
              actualLayerCount: current.layers.length, expectedEffectsPerLayer: inherited.length + 2 };
          });
        } finally { compositor.dispose(); }
      });
      for (const result of results) {
        expect(result.unchangedHead).toBe(true); expect(result.noHistory).toBe(true); expect(result.actualHeadIdentityUnchanged).toBe(true); expect(result.actualLayerCount).toBe(result.expectedActualLayerCount);
        expect(result.actualAfter).toEqual(result.actualBefore);
        if (result.expectedActualLayerCount === 2) expect(result.firstFrame).not.toEqual(result.actualBefore);
        let previous = result.firstFrame;
        for (const frame of result.frames) {
          expect(frame.actual).toEqual(frame.fresh); expect(frame.actual).not.toEqual(previous);
          expect(frame.revision).toBe(result.currentRevision);
          expect(frame.counts).toEqual([result.expectedEffectsPerLayer, result.expectedEffectsPerLayer]);
          for (let pixel = 0; pixel < frame.actual.length / 4; pixel++) if ([0, 1, 6, 7].includes(pixel % 8)) {
            expect(frame.actual.slice(pixel * 4, pixel * 4 + 4)).toEqual(result.firstFrame.slice(pixel * 4, pixel * 4 + 4));
          }
          previous = frame.actual;
        }
      }
    } finally { await browser.close(); await server.close(); }
  }, 30_000);
});
