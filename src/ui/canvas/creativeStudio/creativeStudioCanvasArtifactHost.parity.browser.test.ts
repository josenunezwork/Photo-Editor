import { chromium } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

/**
 * Real-WebGL qualification for the resource primitive used by Studio's host
 * transaction. Unit tests cover ordering and quarantine; this proves that the
 * actual compositor reports the installed transient absent after disposal.
 */
describe('Creative Studio transient compositor cleanup', () => {
  it('removes a checked transient layer from a real compositor', async () => {
    const { server, url } = await startModuleBrowserServer();
    const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2; document.body.appendChild(canvas);
        const compositor = new engine.Compositor(canvas);
        const layer = layers.createRasterLayer({ id: 'studio-transient-cleanup', name: 'Studio transient', width: 2, height: 2 });
        const pixels = new Uint8Array([32, 64, 96, 255, 128, 64, 32, 255, 16, 32, 48, 255, 255, 255, 255, 255]);
        const absentBefore = compositor.layerResourceAbsent(layer.id);
        const installed = compositor.installLayerPixelsChecked(layer, 2, 2, pixels);
        const absentWhileInstalled = compositor.layerResourceAbsent(layer.id);
        compositor.disposeLayerResource(layer.id);
        const absentAfter = compositor.layerResourceAbsent(layer.id);
        canvas.remove();
        return { absentBefore, installed, absentWhileInstalled, absentAfter };
      });
      expect(result).toEqual({ absentBefore: true, installed: true, absentWhileInstalled: false, absentAfter: true });
    } finally {
      await browser.close();
      await server.close();
    }
  }, 60_000);
});
