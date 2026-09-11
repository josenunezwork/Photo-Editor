import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

/**
 * Native qualification for the two bounded readbacks that replaced
 * document-scale work behind one-pixel inspections:
 *
 *  - the Color Picker's non-merged branch, which now reads a <=5x5 source rect
 *    through `readLayerRegionPixelsSrgb` instead of the whole layer, and
 *  - the Pixel Provenance inspector's mask value, which now reads one texel
 *    through `sampleMaskPixelSrgb` instead of the whole mask.
 *
 * Both claim to be BYTE-IDENTICAL to the full readback they replaced. That is
 * a GPU fact — three different fragment shaders, three different framebuffer
 * sizes, and `readPixels` filling from the bottom row — so it is asserted here
 * on Chromium's real WebGL2 backend, never against a fake. A vertical flip or
 * an off-by-one row would pass every Node test in the repo and change the
 * colour the user sees.
 */
async function qualifyBoundedReadbacks(page: Page) {
  return page.evaluate(async () => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const model = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const picker = await (0, eval)('import("/src/ui/canvas/pixelOps/pickerSample.ts")') as typeof import('@/ui/canvas/pixelOps/pickerSample');
    const coverage = await (0, eval)('import("/src/ui/canvas/pixelOps/coverage.ts")') as typeof import('@/ui/canvas/pixelOps/coverage');

    // Deliberately not square and not a power of two: a transposed index or a
    // stride computed from the wrong axis stays hidden on a square surface.
    const width = 37;
    const height = 23;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.appendChild(canvas);
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    const renderer = new engine.Compositor(canvas);

    try {
      const layer = model.createRasterLayer({ id: 'photo', name: 'Photo', width, height, hasMask: true });

      // A value that depends on BOTH axes, so any flip or transpose shows up.
      const pixels = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const offset = (y * width + x) * 4;
          pixels[offset] = (x * 7) % 256;
          pixels[offset + 1] = (y * 11) % 256;
          pixels[offset + 2] = (x * 3 + y * 29) % 256;
          pixels[offset + 3] = 255;
        }
      }
      renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
      renderer.resources.uploadMaskData(
        layer.id,
        width,
        height,
        Float32Array.from({ length: width * height }, (_unused, index) => ((index * 17) % 256) / 255),
      );

      /* ---- the picker's layer branch: rect readback vs full readback ---- */
      const fullLayer = renderer.readLayerPixelsSrgb(layer)!;
      let regionMismatches = 0;
      let pickedMismatches = 0;
      let windowsBuilt = 0;

      for (const sampleSize of [1, 3, 5]) {
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const sampleWindow = picker.pickerSampleWindow(width, height, x, y, sampleSize);
            if (!sampleWindow) throw new Error('Picker window refused an in-bounds source point.');
            windowsBuilt += 1;
            const region = renderer.readLayerRegionPixelsSrgb(layer, {
              x: sampleWindow.rect.x,
              y: sampleWindow.rect.y,
              w: sampleWindow.rect.width,
              h: sampleWindow.rect.height,
            });
            if (!region) throw new Error('Regional readback refused an in-bounds rect.');

            for (let row = 0; row < region.height; row += 1) {
              for (let column = 0; column < region.width; column += 1) {
                for (let channel = 0; channel < 4; channel += 1) {
                  const here = region.data[(row * region.width + column) * 4 + channel];
                  const there = fullLayer.data[((sampleWindow.rect.y + row) * width + sampleWindow.rect.x + column) * 4 + channel];
                  if (here !== there) regionMismatches += 1;
                }
              }
            }

            const bounded = coverage.samplePixels(region, sampleWindow.x, sampleWindow.y, sampleSize);
            const whole = coverage.samplePixels(fullLayer, x, y, sampleSize);
            if (!bounded || !whole
              || bounded.r !== whole.r || bounded.g !== whole.g || bounded.b !== whole.b || bounded.a !== whole.a) {
              pickedMismatches += 1;
            }
          }
        }
      }

      /* ---- provenance's mask value: one texel vs the whole mask ---- */
      const fullMask = renderer.readMaskPixelsSrgb(layer)!;
      let maskMismatches = 0;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const one = renderer.sampleMaskPixelSrgb(layer, x, y);
          const whole = (fullMask.data[(y * fullMask.width + x) * 4] ?? 0) / 255;
          if (one !== whole) maskMismatches += 1;
        }
      }

      const outOfBounds = [
        renderer.sampleMaskPixelSrgb(layer, -1, 0),
        renderer.sampleMaskPixelSrgb(layer, 0, -1),
        renderer.sampleMaskPixelSrgb(layer, width, 0),
        renderer.sampleMaskPixelSrgb(layer, 0, height),
        renderer.sampleMaskPixelSrgb(layer, 1.5, 2),
      ];

      const unmasked = model.createRasterLayer({ id: 'unmasked', name: 'Unmasked', width, height });
      const maskedWithoutResource = model.createRasterLayer({ id: 'ghost', name: 'Ghost', width, height, hasMask: true });

      // A transformed quadrilateral has no truthful source-space rect, so the
      // regional read refuses it — which is why the picker keeps the full
      // readback as a fallback rather than deleting it.
      const quadLayer = model.createRasterLayer({ id: 'photo', name: 'Photo', width, height });
      quadLayer.quad = { corners: [{ x: 2, y: 1 }, { x: width, y: 3 }, { x: width - 4, y: height }, { x: 0, y: height - 2 }] };

      return {
        windowsBuilt,
        regionMismatches,
        pickedMismatches,
        maskMismatches,
        maskTexels: width * height,
        fullMaskWidth: fullMask.width,
        fullMaskHeight: fullMask.height,
        outOfBounds,
        unmaskedSample: renderer.sampleMaskPixelSrgb(unmasked, 0, 0),
        missingResourceSample: renderer.sampleMaskPixelSrgb(maskedWithoutResource, 0, 0),
        quadRegion: renderer.readLayerRegionPixelsSrgb(quadLayer, { x: 0, y: 0, w: 3, h: 3 }),
        quadFull: renderer.readLayerPixelsSrgb(quadLayer) !== null,
        glError: gl.getError(),
      };
    } finally {
      renderer.dispose();
      canvas.remove();
    }
  });
}

describe('bounded one-pixel readbacks on the native renderer', () => {
  it('are byte-identical to the full readbacks they replaced', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await qualifyBoundedReadbacks(page);

        // 37 x 23 source positions at three sample sizes.
        expect(result.windowsBuilt).toBe(37 * 23 * 3);
        expect(result.regionMismatches).toBe(0);
        expect(result.pickedMismatches).toBe(0);

        expect(result.fullMaskWidth).toBe(37);
        expect(result.fullMaskHeight).toBe(23);
        expect(result.maskTexels).toBe(37 * 23);
        expect(result.maskMismatches).toBe(0);

        // Out of the mask reports no coverage instead of throwing, which is
        // what the old out-of-range index produced; a throw here would fail
        // the whole inspection through its outer catch.
        expect(result.outOfBounds).toEqual([0, 0, 0, 0, 0]);
        // "No mask resource" stays distinguishable from "zero coverage".
        expect(result.unmaskedSample).toBeNull();
        expect(result.missingResourceSample).toBeNull();

        // The quad fallback the picker depends on is real.
        expect(result.quadRegion).toBeNull();
        expect(result.quadFull).toBe(true);

        expect(result.glError).toBe(0);
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 120_000);
});
