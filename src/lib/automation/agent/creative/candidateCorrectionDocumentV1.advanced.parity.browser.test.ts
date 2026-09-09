import { launchModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('creative full reference stack GPU continuity', () => {
  it('preserves mixed, spatial and exposure references through corrections and retained light balance', async () => {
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
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const width = 8; const height = 4;
        const source = documents.createDocument({ id: 'doc', name: 'Photo', width, height,
          layers: [layers.createRasterLayer({ id: 'base', name: 'Photo', width, height })], activeLayerId: 'base' });
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const compositor = new engine.Compositor(canvas);
        try {
          const bytes = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : 45 + index % 130);
          for (const id of ['base', 'top', 'oracle-top']) compositor.uploadPixelsToLayer(id, width, height, bytes);
          const mask = Float32Array.from({ length: width * height }, (_, i) => [0, 0, 85 / 255, 170 / 255, 1, 1, 0, 0][i % width]!);
          for (const id of ['top', 'oracle-top']) compositor.resources.uploadMaskData(id, width, height, mask);
          const read = (doc: import('@/model/Document').Document) => { compositor.invalidate(); return [...compositor.readCompositePixelsSrgb(doc).data]; };
          const treatments: import('./creativeSessionTypes').CreativeWholePhotoTreatmentV1[] = [
            { templateId: 'exposure-temperature-v1', exposureMilliEv: 250, temperaturePermille: -100 },
            { templateId: 'soft-detail' }, { templateId: 'exposure-v1', exposureMilliEv: 2000 }];
          return treatments.map(treatment => {
            const referenceIds = treatment.templateId === 'exposure-temperature-v1' ? ['primary', 'ref-temp'] : ['primary'];
            const reference = directions.buildCreativeTypedCandidateDocumentV1({ sourceDocument: source, sourceLayerId: 'base', treatment, ownedEffectIds: referenceIds });
            if (!reference.ok) throw new Error(reference.code);
            const inherited = reference.document.layers[0]!.effects.filter(effect => effect.type !== 'color-temperature').map((_, i) => `inherited-${i}`);
            const args: import('./creativeSessionTypes').CreativeCorrectionDocumentInputV1 = {
              referenceDocument: reference.document, currentDocument: reference.document, referenceTreatment: treatment,
              referenceOwnedEffectIds: referenceIds, correctionInheritedEffectIds: inherited,
              ownership: { baseLayerId: 'base', baseEffectId: 'primary', correctionLayerId: 'top', correctionEffectId: 'regional-temp' },
              intent: { kind: 'correction', target: 'region', preservation: 'keep-complement', tint: 0, temperaturePermille: 80,
                semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'ref', referenceCandidateId: 'ref' },
              region: { acceptanceId: 'region', referenceCandidateId: 'ref', width, height, maskDigest: 'a'.repeat(64), sourceGridMapping: 'identity-v1',
                source: { documentId: 'doc', revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'source' } },
            };
            const first = corrections.buildCreativeCorrectionDocumentV1(args); if (!first.ok) throw new Error(first.code);
            const second = corrections.buildCreativeCorrectionDocumentV1({ ...args, currentDocument: first.document, intent: { ...args.intent, temperaturePermille: -60 } });
            if (!second.ok) throw new Error(second.code);
            const lightIntent: import('./creativeSessionTypes').CreativeLightBalanceIntentV1 = { kind: 'light-balance', target: 'both-regions', balanceMillistops: 500, liftMillistops: 100,
              semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'second', referenceCandidateId: 'ref' };
            const light = instruments.buildCreativeInstrumentDocumentV1({ ...args, currentDocument: second.document, intent: lightIntent,
              temperaturePermille: -60, insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside' });
            if (!light.ok) throw new Error(light.code);
            const later = corrections.buildCreativeCorrectionDocumentV1({ ...args, currentDocument: light.document, intent: { ...args.intent, temperaturePermille: -50 },
              retainedInstrument: { intent: lightIntent, insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside' } });
            if (!later.ok) throw new Error(later.code);
            // Independent full graph: source-identical branch keeps the frozen non-temperature treatment.
            const oracle = structuredClone(reference.document); const top = structuredClone(oracle.layers[0]!);
            top.id = 'oracle-top'; top.hasMask = true;
            top.effects = top.effects.filter(effect => effect.type !== 'color-temperature').map((effect, i) => ({ ...effect, id: `oracle-inherited-${i}` }));
            top.effects.push({ id: 'oracle-temp', type: 'color-temperature', enabled: true, opacity: 1, params: { temperature: -.05, tint: 0 } },
              { id: 'oracle-inside', type: 'exposure', enabled: true, opacity: 1, params: { exposure: .6, blackLevel: 0 } });
            oracle.layers[0]!.effects.push({ id: 'oracle-outside', type: 'exposure', enabled: true, opacity: 1, params: { exposure: -.4, blackLevel: 0 } });
            oracle.layers.push(top);
            return { reference: read(reference.document), first: read(first.document), second: read(second.document), light: read(light.document),
              later: read(later.document), oracle: read(oracle), counts: later.document.layers.map(layer => layer.effects.length) };
          });
        } finally { compositor.dispose(); }
      });
      for (const result of results) {
        expect(result.later).toEqual(result.oracle);
        expect(result.first).not.toEqual(result.second);
        expect(result.later).not.toEqual(result.light);
        expect(result.counts).toHaveLength(2);
        for (let y = 0; y < 4; y++) for (const x of [0, 1, 6, 7]) {
          const offset = (y * 8 + x) * 4;
          expect(result.second.slice(offset, offset + 4)).toEqual(result.reference.slice(offset, offset + 4));
          expect(result.later.slice(offset, offset + 4)).toEqual(result.light.slice(offset, offset + 4));
        }
      }
    } finally { await browser.close(); await server.close(); }
  }, 30_000);
});
