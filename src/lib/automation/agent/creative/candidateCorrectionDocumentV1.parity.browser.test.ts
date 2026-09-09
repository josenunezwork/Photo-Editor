import { launchModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('creative candidate graph real GPU parity', () => {
  it('renders the exact initial and repeated correction graph without accumulating treatment', async () => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const result = await page.evaluate(async () => {
        const initialModule = await (0, eval)('import("/src/lib/automation/agent/creative/candidateInitialDocumentV1.ts")') as typeof import('./candidateInitialDocumentV1');
        const correctionModule = await (0, eval)('import("/src/lib/automation/agent/creative/candidateCorrectionDocumentV1.ts")') as typeof import('./candidateCorrectionDocumentV1');
        const documentModule = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layerModule = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const engineModule = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const width = 8; const height = 4;
        const source = documentModule.createDocument({ id: 'gpu-doc', name: 'GPU sample', width, height,
          layers: [layerModule.createRasterLayer({ id: 'base', name: 'GPU sample', width, height })], activeLayerId: 'base' });
        const initial = initialModule.buildCreativeInitialDocumentV1({ sourceDocument: source, sourceLayerId: 'base', ownedEffectId: 'warm',
          intent: { kind: 'initial', templateId: 'cc-warm-evening-v1' } });
        if (!initial.ok) throw new Error('initial builder refused');
        const args: import('./creativeSessionTypes').CreativeCorrectionDocumentInputV1 = {
          referenceDocument: initial.document, currentDocument: source,
          ownership: { baseLayerId: 'base', baseEffectId: 'warm', correctionLayerId: 'top', correctionEffectId: 'regional-warm' },
          intent: { kind: 'correction', target: 'region', preservation: 'keep-complement', temperaturePermille: 80, tint: 0,
            semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'initial', referenceCandidateId: 'initial' },
          region: { acceptanceId: 'region', referenceCandidateId: 'initial', width, height, maskDigest: 'a'.repeat(64),
            sourceGridMapping: 'identity-v1', source: { documentId: source.id, revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'source' } },
        };
        const first = correctionModule.buildCreativeCorrectionDocumentV1(args);
        if (!first.ok) throw new Error('first correction refused');
        first.document.revision += 1;
        const second = correctionModule.buildCreativeCorrectionDocumentV1({ ...args, currentDocument: first.document,
          intent: { ...args.intent, parentCandidateId: 'kept-first', temperaturePermille: -60 } });
        if (!second.ok) throw new Error('second correction refused');
        // Explicit reference graph, independently assembled from the source.
        const oracle = structuredClone(source);
        oracle.layers[0]!.effects = [{ id: 'oracle-warm', type: 'color-temperature', enabled: true, opacity: 1, params: { temperature: .18, tint: 0 } }];
        const oracleTop = structuredClone(oracle.layers[0]!);
        oracleTop.id = 'oracle-top'; oracleTop.hasMask = true; oracleTop.maskEnabled = true; oracleTop.maskLinked = true;
        oracleTop.effects = [{ id: 'oracle-regional', type: 'color-temperature', enabled: true, opacity: 1, params: { temperature: -.06, tint: 0 } }];
        oracle.layers.push(oracleTop);
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const compositor = new engineModule.Compositor(canvas);
        try {
          const pixels = new Uint8Array(width * height * 4);
          for (let i = 0; i < width * height; i++) pixels.set([55 + i * 3, 75 + i * 2, 105 + i, 255], i * 4);
          for (const id of ['base', 'top', 'oracle-top']) compositor.uploadPixelsToLayer(id, width, height, pixels);
          // Repeated rows isolate graph parity; CC2 owns asymmetric orientation proof.
          const mask = Float32Array.from({ length: width * height }, (_, i) => [0, 0, 85 / 255, 170 / 255, 1, 1, 0, 0][i % width]!);
          compositor.resources.uploadMaskData('top', width, height, mask);
          compositor.resources.uploadMaskData('oracle-top', width, height, mask);
          const read = (doc: import('@/model/Document').Document) => {
            compositor.invalidate();
            return [...compositor.readCompositePixelsSrgb(doc).data];
          };
          return { source: read(source), initial: read(initial.document), first: read(first.document),
            second: read(second.document), oracle: read(oracle), layerCount: second.document.layers.length,
            effectIds: second.document.layers.map(layer => layer.effects.map(effect => effect.id)),
            renderer: canvas.getContext('webgl2')!.getParameter(canvas.getContext('webgl2')!.RENDERER) as string };
        } finally { compositor.dispose(); }
      });
      expect(result.renderer.length).toBeGreaterThan(0);
      expect(result.initial).not.toEqual(result.source);
      expect(result.first).not.toEqual(result.initial);
      expect(result.second).not.toEqual(result.first);
      expect(result.second).toEqual(result.oracle);
      expect(result.layerCount).toBe(2);
      expect(result.effectIds).toEqual([['warm'], ['regional-warm']]);
      for (let y = 0; y < 4; y++) for (const x of [0, 1, 6, 7]) {
        const offset = (y * 8 + x) * 4;
        expect(result.second.slice(offset, offset + 4)).toEqual(result.initial.slice(offset, offset + 4));
      }
    } finally { await browser.close(); await server.close(); }
  }, 30_000);
});
