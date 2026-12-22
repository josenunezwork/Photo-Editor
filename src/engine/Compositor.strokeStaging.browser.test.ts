import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

/**
 * Native qualification for the reused per-gesture staging textures.
 *
 * `coverageStrokeTexture` is allocated at the FULL drawable size (only the
 * dirty rect is ever uploaded into it) and nothing released it: it outlived the
 * stroke, the document and the tab switch, because the compositor's lifetime is
 * the canvas mount's, not the document's. `clear()` — the branch CanvasView
 * renders when no document is presented — now releases it, and
 * `creativeNativeAllocationStats().stagingBytes` makes the allocation
 * observable.
 *
 * Speed is not the contract here; identical pixels are. This runs the same
 * region paint three ways — against a freshly allocated staging texture, against
 * one still holding a previous rect's texels, and against one reallocated after
 * a release — and requires all three readbacks to be byte-identical. GL state is
 * only real on a real driver, so this is a browser gate rather than a unit test.
 */
async function qualifyStrokeStaging(page: Page) {
  return page.evaluate(async () => {
    const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
    const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
    const width = 256;
    const height = 256;
    const layer = layers.createRasterLayer({ id: 'staging-layer', name: 'Staging layer', width, height });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.appendChild(canvas);
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    const renderer = new engine.Compositor(canvas);

    try {
      // A deterministic, non-uniform base so a dropped or mis-sampled coverage
      // texel changes the readback rather than hiding in flat colour.
      const base = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : (index * 7) % 251);
      renderer.uploadPixelsToLayer(layer.id, width, height, base);
      if (!renderer.copyLayerTexture(layer.id, 'staging-backup')) throw new Error('backup copy failed');

      const rect = { x: 32, y: 48, w: 64, h: 40 };
      const coverage = new Uint8Array(rect.w * rect.h * 4);
      for (let index = 0; index < rect.w * rect.h; index += 1) {
        const value = (index * 13) % 256;
        coverage[index * 4] = value;
        coverage[index * 4 + 1] = value;
        coverage[index * 4 + 2] = value;
        coverage[index * 4 + 3] = 255;
      }
      const color = [0.2, 0.6, 0.9, 1] as const;
      const paint = () => renderer.applyCoverageRegionToDrawable(
        layer.id, 'layer', 'staging-backup', width, height, rect, coverage, color, 0.75,
      );
      const read = () => Uint8Array.from(renderer.readLayerPixelsSrgb(layer)!.data);
      const same = (left: Uint8Array, right: Uint8Array) => left.length === right.length
        && left.every((value, index) => value === right[index]);

      // The byte counters alone cannot tell "handle deleted" from "reference
      // dropped, VRAM leaked" — and the leak is the whole finding. Read the
      // live GL name straight off the private field and ask the driver.
      const stagingHandle = () => (renderer as unknown as {
        coverageStrokeTexture: { readonly handle: WebGLTexture } | null;
      }).coverageStrokeTexture?.handle ?? null;

      const untouched = read();
      const idleStagingBytes = renderer.creativeNativeAllocationStats().stagingBytes;

      // (1) Fresh allocation.
      paint();
      const afterFirstPaint = renderer.creativeNativeAllocationStats();
      const first = read();

      // (2) Warm reuse, deliberately dirtied: paint a DIFFERENT rect first so
      // the retained staging texture holds stale texels outside `rect`, then
      // repaint `rect` from the same backup. The scissor must confine the write
      // and the upload must overwrite every sampled texel.
      const otherRect = { x: 120, y: 8, w: 80, h: 90 };
      renderer.restoreLayerTexture('staging-backup', layer.id);
      renderer.applyCoverageRegionToDrawable(
        layer.id, 'layer', 'staging-backup', width, height, otherRect,
        new Uint8Array(otherRect.w * otherRect.h * 4).fill(255), color, 0.75,
      );
      renderer.restoreLayerTexture('staging-backup', layer.id);
      paint();
      const reused = read();

      // (3) Release, then reallocate. `clear()` nulls the field, so the next
      // paint takes the allocate branch and must upload before its first sample.
      const beforeClear = renderer.creativeNativeAllocationStats();
      const pooledBeforeClear = renderer.pool.allocationStats().estimatedTextureBytes;
      const retainedHandle = stagingHandle();
      const retainedHandleAlive = retainedHandle !== null && gl.isTexture(retainedHandle);
      renderer.clear({ width, height, dpr: 1 });
      const afterClear = renderer.creativeNativeAllocationStats();
      const pooledReleasedBytes = pooledBeforeClear - renderer.pool.allocationStats().estimatedTextureBytes;
      const retainedHandleDeleted = retainedHandle !== null && !gl.isTexture(retainedHandle);
      renderer.restoreLayerTexture('staging-backup', layer.id);
      paint();
      const afterRelease = renderer.creativeNativeAllocationStats();
      const reallocated = read();
      const secondHandle = stagingHandle();

      const glError = gl.getError();
      renderer.dispose();
      const disposed = renderer.creativeNativeAllocationStats();
      const secondHandleDeleted = secondHandle !== null && !gl.isTexture(secondHandle);

      return {
        idleStagingBytes,
        firstPaintStagingBytes: afterFirstPaint.stagingBytes,
        // The staging buffer has to reach the headline figure, not sit beside it.
        firstPaintCountedInMain: afterFirstPaint.estimatedMainTextureBytes >= afterFirstPaint.stagingBytes
          && afterFirstPaint.stagingBytes > 0,
        // `clear()` also empties the pool, which holds the rollback target the restores above borrowed.
        clearReleasedBytes: beforeClear.estimatedMainTextureBytes - afterClear.estimatedMainTextureBytes - pooledReleasedBytes,
        afterClearStagingBytes: afterClear.stagingBytes,
        reallocatedStagingBytes: afterRelease.stagingBytes,
        disposedStagingBytes: disposed.stagingBytes,
        disposedMainBytes: disposed.estimatedMainTextureBytes,
        retainedHandleAlive,
        retainedHandleDeleted,
        reallocatedHandleIsNew: secondHandle !== null && secondHandle !== retainedHandle,
        secondHandleDeleted,
        paintChangedPixels: !same(untouched, first),
        reusedMatchesFirst: same(reused, first),
        reallocatedMatchesFirst: same(reallocated, first),
        glError,
      };
    } finally {
      renderer.dispose();
      canvas.remove();
    }
  });
}

describe('stroke staging texture retention', () => {
  it('releases the drawable-sized coverage buffer on clear and repaints identically', async () => {
    const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        const result = await qualifyStrokeStaging(page);

        // Nothing staged before the first region paint.
        expect(result.idleStagingBytes).toBe(0);
        // The coverage buffer is drawable-sized RGBA8, whatever the rect is.
        expect(result.firstPaintStagingBytes).toBe(256 * 256 * 4);
        expect(result.firstPaintCountedInMain).toBe(true);

        // The release is the finding: `clear()` gives the whole buffer back.
        expect(result.clearReleasedBytes).toBe(256 * 256 * 4);
        expect(result.afterClearStagingBytes).toBe(0);
        expect(result.reallocatedStagingBytes).toBe(256 * 256 * 4);

        // Dropping the reference is not freeing the VRAM. The driver has to
        // agree the name is gone, or this "release" is the leak it replaced.
        expect(result.retainedHandleAlive).toBe(true);
        expect(result.retainedHandleDeleted).toBe(true);
        expect(result.reallocatedHandleIsNew).toBe(true);
        expect(result.secondHandleDeleted).toBe(true);

        // `Texture.destroy()` keeps width/height readable, so dispose must null
        // the fields or the renderer keeps billing freed handles forever.
        expect(result.disposedStagingBytes).toBe(0);
        expect(result.disposedMainBytes).toBe(0);

        // Faster is worthless if the pixels move.
        expect(result.paintChangedPixels).toBe(true);
        expect(result.reusedMatchesFirst).toBe(true);
        expect(result.reallocatedMatchesFirst).toBe(true);
        expect(result.glError).toBe(0);
      } finally {
        await page.close();
      }
    } finally {
      await close();
    }
  }, 60_000);
});
