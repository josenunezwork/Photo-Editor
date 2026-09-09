import { launchModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('Light Balance GPU response', () => {
  it('changes balance and lift independently and restores the fixed reference treatment', async () => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const readings = await page.evaluate(async () => {
        const initial = await (0, eval)('import("/src/lib/automation/agent/creative/candidateInitialDocumentV1.ts")') as typeof import('./candidateInitialDocumentV1');
        const instrument = await (0, eval)('import("/src/lib/automation/agent/creative/instrumentDerivationV1.ts")') as typeof import('./instrumentDerivationV1');
        const documents = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const width = 8; const height = 4;
        const source = documents.createDocument({ id: 'doc', name: 'Light sample', width, height,
          layers: [layers.createRasterLayer({ id: 'base', name: 'Light sample', width, height })], activeLayerId: 'base' });
        const reference = initial.buildCreativeInitialDocumentV1({ sourceDocument: source, sourceLayerId: 'base', ownedEffectId: 'warm',
          intent: { kind: 'initial', templateId: 'cc-warm-evening-v1' } });
        if (!reference.ok) throw new Error('reference refused');
        const input: import('./creativeSessionTypes').CreativeInstrumentDocumentInputV1 = {
          referenceDocument: reference.document, currentDocument: source, temperaturePermille: 80,
          insideExposureEffectId: 'inside', outsideExposureEffectId: 'outside',
          ownership: { baseLayerId: 'base', baseEffectId: 'warm', correctionLayerId: 'top', correctionEffectId: 'regional-warm' },
          intent: { kind: 'light-balance', target: 'both-regions', balanceMillistops: 0, liftMillistops: 0,
            semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'reference', referenceCandidateId: 'reference' },
          region: { acceptanceId: 'region', referenceCandidateId: 'reference', width, height, maskDigest: 'a'.repeat(64),
            sourceGridMapping: 'identity-v1', source: { documentId: 'doc', revision: source.revision, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot' } },
        };
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const compositor = new engine.Compositor(canvas);
        try {
          const sourcePixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : 55 + i % 53);
          compositor.uploadPixelsToLayer('base', width, height, sourcePixels);
          compositor.uploadPixelsToLayer('top', width, height, sourcePixels);
          compositor.resources.uploadMaskData('top', width, height, Float32Array.from({ length: width * height }, (_, i) => [0, 0, 1 / 3, 2 / 3, 1, 1, 0, 0][i % width]!));
          const read = (balance: number, lift: number, current = source) => {
            const built = instrument.buildCreativeInstrumentDocumentV1({ ...input, currentDocument: current,
              intent: { ...input.intent, balanceMillistops: balance, liftMillistops: lift } });
            if (!built.ok) throw new Error(`instrument refused: ${built.code}`);
            compositor.invalidate();
            return { document: built.document, pixels: [...compositor.readCompositePixelsSrgb(built.document).data] };
          };
          const zero = read(0, 0);
          const positiveBalance = read(200, 0);
          const negativeBalance = read(-200, 0);
          const positiveLift = read(0, 200);
          const negativeLift = read(0, -200);
          const restored = read(0, 0, positiveBalance.document);
          return { zero: zero.pixels, positiveBalance: positiveBalance.pixels, negativeBalance: negativeBalance.pixels,
            positiveLift: positiveLift.pixels, negativeLift: negativeLift.pixels, restored: restored.pixels,
            effectCounts: restored.document.layers.map(layer => layer.effects.length) };
        } finally { compositor.dispose(); }
      });
      const sum = (pixels: number[], positions: number[]) => positions.reduce((total, x) =>
        total + [0, 1, 2].reduce((channels, c) => channels + pixels[x * 4 + c]!, 0), 0);
      const inside = [4, 5]; const outside = [0, 1, 6, 7];
      expect(sum(readings.positiveBalance, inside)).toBeGreaterThan(sum(readings.zero, inside));
      expect(sum(readings.positiveBalance, outside)).toBeLessThan(sum(readings.zero, outside));
      expect(sum(readings.negativeBalance, inside)).toBeLessThan(sum(readings.zero, inside));
      expect(sum(readings.negativeBalance, outside)).toBeGreaterThan(sum(readings.zero, outside));
      for (const region of [inside, outside]) {
        expect(sum(readings.positiveLift, region)).toBeGreaterThan(sum(readings.zero, region));
        expect(sum(readings.negativeLift, region)).toBeLessThan(sum(readings.zero, region));
      }
      expect(readings.restored).toEqual(readings.zero);
      expect(readings.effectCounts).toEqual([2, 2]);
    } finally { await browser.close(); await server.close(); }
  }, 30_000);
});
