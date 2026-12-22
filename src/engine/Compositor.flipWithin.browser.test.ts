import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

/** Flip Horizontal and Vertical on a painted layer mirror the paint where it is, on real WebGL2. */
describe('Compositor.flipLayerResources on WebGL2', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  it('mirrors only the named part, exactly, and undoes itself', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('./Compositor');
        const width = 13, height = 9;
        const box = { x: 2, y: 1, w: 5, h: 4 };
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8;
        const renderer = new engine.Compositor(canvas);
        const image = document.createElement('canvas'); image.width = width; image.height = height;
        const context = image.getContext('2d')!;
        const pixels = context.createImageData(width, height);
        for (let i = 0; i < width * height; i += 1) pixels.data.set([i * 2, 255 - i * 2, i % 7 * 30, 255], i * 4);
        context.putImageData(pixels, 0, 0);
        renderer.uploadImageToLayer('paint', image);
        const texture = (renderer as unknown as { resources: { getTexture(id: string): import('./gl/texture').Texture } }).resources.getTexture('paint');
        const gl = canvas.getContext('webgl2')!;
        // One string per texel, top row first.
        const read = () => {
          const fb = gl.createFramebuffer();
          gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
          const out = new Float32Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, out);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb);
          return Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
            const i = ((height - 1 - y) * width + x) * 4;
            return [...out.slice(i, i + 4)].join();
          }));
        };
        const before = read();
        renderer.flipLayerResources('paint', true, false, box); const across = read();
        renderer.flipLayerResources('paint', true, false, box); const back = read();
        renderer.flipLayerResources('paint', false, true, box); const down = read();
        renderer.flipLayerResources('paint', false, true, box);
        renderer.flipLayerResources('paint', true, false); const whole = read();
        renderer.dispose();
        return { box, before, across, back, down, whole };
      });
      const { box, before } = result;
      const inside = (x: number, y: number) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
      expect(new Set(before.flat()).size).toBe(13 * 9);
      expect(result.across).toEqual(before.map((row, y) => row.map((value, x) => inside(x, y) ? row[2 * box.x + box.w - 1 - x] : value)));
      expect(result.down).toEqual(before.map((row, y) => row.map((value, x) => inside(x, y) ? before[2 * box.y + box.h - 1 - y]![x] : value)));
      expect(result.back).toEqual(before);
      expect(result.whole).toEqual(before.map((row) => [...row].reverse()));
    } finally {
      await page.close();
    }
  });
});
