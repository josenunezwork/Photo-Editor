import { launchModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('creative series document-scope GPU parity', () => {
  it('renders native document adjustment layers exactly at both accepted bounds', async () => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const result = await page.evaluate(async () => {
        const builder = await (0, eval)('import("/src/lib/automation/agent/creative/candidateDerivationSeriesV1.ts")') as typeof import('./candidateDerivationSeriesV1');
        const mutation = await (0, eval)('import("/src/lib/automation/agent/layer/agentAdjustmentDocumentMutation.ts")') as typeof import('@/lib/automation/agent/layer/agentAdjustmentDocumentMutation');
        const documents = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const width = 8; const height = 4;
        const source = documents.createDocument({ id: 'doc', name: 'Series', width, height,
          layers: [layers.createRasterLayer({ id: 'source', name: 'Series', width, height })], activeLayerId: 'source' });
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const compositor = new engine.Compositor(canvas);
        try {
          const bytes = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : 45 + index % 170);
          compositor.uploadPixelsToLayer('source', width, height, bytes);
          const read = (doc: import('@/model/Document').Document) => { compositor.invalidate(); return [...compositor.readCompositePixelsSrgb(doc).data]; };
          const original = read(source);
          const probes = [-1, 0, 1].map(sign => {
            const built = builder.buildCreativeSeriesDocumentV1({ sourceDocument: source, sourceLayerId: 'source',
              treatment: { templateId: 'exposure-temperature-v1', exposureMilliEv: sign * 750, temperaturePermille: sign * 100 },
              ownedEffectIds: ['exposure', 'temperature'], ownedAdjustmentLayerIds: ['exposure-layer', 'temperature-layer'] });
            if (!built.ok) throw new Error(built.code);
            let native = mutation.agentAdjustmentAfterDocumentV1(source, null, { action: 'add', target: 'document', op: 'exposure', params: { exposure: sign * .75, blackLevel: 0 } });
            if (typeof native === 'string') throw new Error(native);
            native = mutation.agentAdjustmentAfterDocumentV1(native, null, { action: 'add', target: 'document', op: 'color-temperature', params: { temperature: sign * .1, tint: 0 } });
            if (typeof native === 'string') throw new Error(native);
            return { sign, actual: read(built.document), native: read(native), layers: built.document.layers.map(layer => layer.type) };
          });
          return { original, probes };
        } finally { compositor.dispose(); }
      });
      for (const probe of result.probes) {
        expect(probe.layers).toEqual(['raster', 'adjustment', 'adjustment']);
        expect(probe.actual).toEqual(probe.native);
        if (probe.sign !== 0) expect(probe.actual).not.toEqual(result.original);
      }
    } finally { await browser.close(); await server.close(); }
  }, 30_000);
});
