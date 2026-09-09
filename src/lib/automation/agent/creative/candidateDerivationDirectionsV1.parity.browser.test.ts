import { launchModuleBrowser } from '@/test/moduleBrowser';
import { describe, expect, it } from 'vitest';
import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('creative whole-photo direction GPU evidence', () => {
  it('produces different color, contrast and detail responses on a patterned neutral image', async () => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await launchModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage(); await page.goto(url);
      const result = await page.evaluate(async () => {
        const builder = await (0, eval)('import("/src/lib/automation/agent/creative/candidateDerivationDirectionsV1.ts")') as typeof import('./candidateDerivationDirectionsV1');
        const documents = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const width = 32; const height = 16;
        const source = documents.createDocument({ id: 'doc', name: 'Direction sample', width, height,
          layers: [layers.createRasterLayer({ id: 'source', name: 'Direction sample', width, height })], activeLayerId: 'source' });
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const compositor = new engine.Compositor(canvas);
        try {
          const pixels = new Uint8Array(width * height * 4);
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const gray = 80 + Math.floor(x / 4) * 4 + ((x + y) % 2) * 50;
            pixels.set([gray, gray, gray, 255], (y * width + x) * 4);
          }
          compositor.uploadPixelsToLayer('source', width, height, pixels);
          const read = (document: import('@/model/Document').Document) => {
            compositor.invalidate(); return [...compositor.readCompositePixelsSrgb(document).data];
          };
          const directions = (['warm-color', 'tonal-contrast', 'soft-detail'] as const).map(directionId => {
            const built = builder.buildCreativeDirectionDocumentV1({ sourceDocument: source, sourceLayerId: 'source', directionId, ownedEffectId: directionId });
            if (!built.ok) throw new Error(`direction refused: ${built.code}`);
            return { directionId, pixels: read(built.document) };
          });
          const original = read(source);
          const offers = directions.map((direction, sequence) => ({ candidateId: direction.directionId,
            referenceCandidateId: 'reference', parentCandidateId: 'reference', directionId: direction.directionId, sequence }));
          const screened = builder.selectCreativeDistinctDirectionsV1('reference', { width, height, data: Uint8Array.from(original) },
            offers, new Map(directions.map(direction => [direction.directionId, { width, height, data: Uint8Array.from(direction.pixels) }])));
          return { source: original, directions, width, height, screened: screened.map(direction => direction.directionId) };
        } finally { compositor.dispose(); }
      });
      const edge = (pixels: number[]) => {
        let total = 0;
        for (let y = 0; y < result.height; y++) for (let x = 1; x < result.width; x++) {
          total += Math.abs(pixels[(y * result.width + x) * 4]! - pixels[(y * result.width + x - 1) * 4]!);
        }
        return total / (result.height * (result.width - 1));
      };
      const redMinusBlue = (pixels: number[]) => {
        let sum = 0; for (let i = 0; i < pixels.length; i += 4) sum += pixels[i]! - pixels[i + 2]!;
        return sum / (pixels.length / 4);
      };
      const [warm, contrast, soft] = result.directions;
      expect(result.screened).toEqual(['warm-color', 'tonal-contrast', 'soft-detail']);
      expect(warm!.pixels).not.toEqual(contrast!.pixels);
      expect(warm!.pixels).not.toEqual(soft!.pixels);
      expect(contrast!.pixels).not.toEqual(soft!.pixels);
      for (const direction of result.directions) expect(direction.pixels).not.toEqual(result.source);
      expect(redMinusBlue(warm!.pixels)).toBeGreaterThan(redMinusBlue(result.source));
      expect(edge(contrast!.pixels)).toBeGreaterThan(edge(result.source));
      expect(edge(soft!.pixels)).toBeLessThan(edge(result.source));
      console.info('CC4 direction fixture metrics', JSON.stringify({ sourceEdge: edge(result.source), contrastEdge: edge(contrast!.pixels),
        softEdge: edge(soft!.pixels), sourceRedMinusBlue: redMinusBlue(result.source), warmRedMinusBlue: redMinusBlue(warm!.pixels) }));
    } finally { await browser.close(); await server.close(); }
  }, 30_000);
});
